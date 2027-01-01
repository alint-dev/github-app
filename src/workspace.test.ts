import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'

import { join } from 'pathe'
import { afterEach, describe, expect, it } from 'vitest'

import { buildGitAuthEnv, isSafeOverlayPath, preparePullRequestWorkspace, redactGitSecret } from './workspace'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { force: true, recursive: true })))
})

function git(cwd: string, args: string[]): string {
  return execFileSync('git', [
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.com',
    '-c',
    'commit.gpgsign=false',
    ...args,
  ], { cwd, encoding: 'utf8' }).trim()
}

describe('isSafeOverlayPath', () => {
  it('allows regular JS and TS source files', () => {
    expect(isSafeOverlayPath('src/index.ts')).toBe(true)
    expect(isSafeOverlayPath('packages/stage-ui/src/foo.tsx')).toBe(true)
    expect(isSafeOverlayPath('scripts/check.mjs')).toBe(true)
  })

  it('blocks alint configs, git metadata, workflows, dependencies, traversal, and non-JS/TS files', () => {
    expect(isSafeOverlayPath('alint.config.ts')).toBe(false)
    expect(isSafeOverlayPath('packages/foo/alint.config.mjs')).toBe(false)
    expect(isSafeOverlayPath('.alint/rules.ts')).toBe(false)
    expect(isSafeOverlayPath('.git/hooks/evil.ts')).toBe(false)
    expect(isSafeOverlayPath('.github/workflows/alint.yml')).toBe(false)
    expect(isSafeOverlayPath('.github/scripts/evil.ts')).toBe(false)
    expect(isSafeOverlayPath('node_modules/pkg/index.js')).toBe(false)
    expect(isSafeOverlayPath('../escape.ts')).toBe(false)
    expect(isSafeOverlayPath('/etc/passwd.ts')).toBe(false)
    expect(isSafeOverlayPath('package.json')).toBe(false)
    expect(isSafeOverlayPath('README.md')).toBe(false)
  })
})

describe('buildGitAuthEnv & redactGitSecret', () => {
  it('passes GitHub HTTP Basic auth via ephemeral GIT_CONFIG env variables', () => {
    const token = 'ghs_superSecretToken123'
    const env = buildGitAuthEnv('https://github.com/extra/ignored', token)

    expect(env.GIT_TERMINAL_PROMPT).toBe('0')
    expect(env.GIT_CONFIG_COUNT).toBe('1')
    expect(env.GIT_CONFIG_KEY_0).toBe('http.https://github.com/.extraHeader')
    expect(env.GIT_CONFIG_VALUE_0).toBe(
      `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64')}`,
    )
  })

  it('redacts raw tokens, credential URLs, and basic auth headers', () => {
    const token = 'ghs_superSecretToken123'
    const encoded = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64')
    const raw = `fatal: unable to access 'https://x-access-token:${token}@github.com/acme/api.git/' header AUTHORIZATION: basic ${encoded} raw=${token}`
    const redacted = redactGitSecret(raw, token)

    expect(redacted).not.toContain(token)
    expect(redacted).not.toContain(encoded)
    expect(redacted).toContain('x-access-token:[REDACTED]')
    expect(redacted).toContain('AUTHORIZATION: basic [REDACTED]')
  })
})

describe('preparePullRequestWorkspace', () => {
  it('does not write the clone token to .git/config and skips symlinked ancestor overlays', async () => {
    const root = await mkdtemp(join(tmpdir(), 'alint-workspace-test-'))
    tempDirs.push(root)

    const bareOrigin = join(root, 'acme', 'api.git')
    const seedDir = join(root, 'seed')
    const workRoot = join(root, 'work')
    const outsideDir = join(root, 'outside')

    await mkdir(bareOrigin, { recursive: true })
    await mkdir(seedDir, { recursive: true })
    await mkdir(outsideDir, { recursive: true })

    git(bareOrigin, ['init', '--bare', '--initial-branch=main'])
    git(seedDir, ['init', '--initial-branch=main'])
    git(seedDir, ['remote', 'add', 'origin', bareOrigin])

    await mkdir(join(seedDir, 'src'), { recursive: true })
    await writeFile(join(seedDir, 'alint.config.ts'), 'export default {}', 'utf8')
    await writeFile(join(seedDir, 'src', 'ok.ts'), 'export const v = 1\n', 'utf8')
    await symlink(outsideDir, join(seedDir, 'src', 'escape'))

    git(seedDir, ['add', '.'])
    git(seedDir, ['commit', '-m', 'base commit'])
    git(seedDir, ['push', 'origin', 'main'])

    // Create a PR head branch that modifies both a normal file and a file under the symlinked directory.
    git(seedDir, ['checkout', '-b', 'pr-branch'])
    await writeFile(join(seedDir, 'src', 'ok.ts'), 'export const v = 2\n', 'utf8')
    await rm(join(seedDir, 'src', 'escape'))
    await mkdir(join(seedDir, 'src', 'escape'), { recursive: true })
    await writeFile(join(seedDir, 'src', 'escape', 'pwn.ts'), 'export const pwned = true\n', 'utf8')
    git(seedDir, ['add', '.'])
    git(seedDir, ['commit', '-m', 'pr commit'])
    const headSha = git(seedDir, ['rev-parse', 'HEAD'])
    git(seedDir, ['push', 'origin', 'HEAD:refs/pull/7/head'])

    const secretToken = 'ghs_neverWriteIntoGitConfig'
    const workspace = await preparePullRequestWorkspace({
      baseRef: 'main',
      changedFiles: [
        { filename: 'src/ok.ts', status: 'modified' },
        { filename: 'src/escape/pwn.ts', status: 'added' },
      ],
      headSha,
      pullNumber: 7,
      repository: 'acme/api',
      serverUrl: `file://${root}`,
      token: secretToken,
      workRoot,
    })

    try {
      const gitConfig = await readFile(join(workspace.repoDir, '.git', 'config'), 'utf8')
      expect(gitConfig).not.toContain(secretToken)
      expect(workspace.targets).toEqual(['src/ok.ts'])
      expect(await readFile(join(workspace.repoDir, 'src', 'ok.ts'), 'utf8')).toContain('v = 2')
      expect(existsSync(join(outsideDir, 'pwn.ts'))).toBe(false)
    }
    finally {
      await workspace.cleanup()
    }
  })

  it('redacts the installation token if git clone fails', async () => {
    const root = await mkdtemp(join(tmpdir(), 'alint-workspace-err-'))
    tempDirs.push(root)
    const secretToken = 'ghs_secretShouldNotLeak'

    await expect(preparePullRequestWorkspace({
      baseRef: 'nonexistent-branch',
      changedFiles: [],
      headSha: 'deadbeef',
      pullNumber: 1,
      repository: `acme/${secretToken}`,
      serverUrl: `file://${root}`,
      token: secretToken,
      workRoot: join(root, 'work'),
    })).rejects.toThrow(/\[REDACTED\]/u)
  })
})
