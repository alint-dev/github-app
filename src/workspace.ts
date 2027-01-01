import type { ChangedFile } from './changes'

import process from 'node:process'

import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, lstat, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises'

import { dirname, join, relative, resolve } from 'pathe'
import { x } from 'tinyexec'

export interface PreparedWorkspace {
  cleanup: () => Promise<void>
  repoDir: string
  saveCache: () => Promise<void>
  targets: string[]
}

export interface PrepareWorkspaceOptions {
  baseRef: string
  changedFiles: readonly ChangedFile[]
  headSha: string
  nodeModulesSource?: string
  pullNumber: number
  repository: string
  serverUrl: string
  signal?: AbortSignal
  token: string
  workRoot: string
}

const allowedSourceExtension = /\.(?:js|jsx|ts|tsx|mjs|cjs|mts|cts)$/u
const blockedPathPatterns = [
  /^\/+/u,
  /(?:^|\/)\.\.(?:\/|$)/u,
  /(?:^|\/)alint\.config\.[^/]+$/u,
  /(?:^|\/)\.alint(?:\/|$)/u,
  /(?:^|\/)\.git(?:\/|$)/u,
  /^\.github(?:\/|$)/u,
  /(?:^|\/)node_modules(?:\/|$)/u,
]

interface RunGitOptions {
  env?: NodeJS.ProcessEnv
  redactToken?: string
  signal?: AbortSignal
}

export function buildGitAuthEnv(serverUrl: string, token: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
  }

  if (!token) {
    return env
  }

  const parsed = new URL(serverUrl)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return env
  }

  const credentials = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64')
  return {
    ...env,
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `http.${parsed.origin}/.extraHeader`,
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${credentials}`,
  }
}

export function hasAlintConfig(repoDir: string): boolean {
  return [
    'alint.config.ts',
    'alint.config.mts',
    'alint.config.cts',
    'alint.config.js',
    'alint.config.mjs',
    'alint.config.cjs',
    'alint.config.toml',
  ].some(name => existsSync(join(repoDir, name)))
}

export function isSafeOverlayPath(filePath: string): boolean {
  if (!filePath || !allowedSourceExtension.test(filePath)) {
    return false
  }

  return !blockedPathPatterns.some(pattern => pattern.test(filePath))
}

export async function preparePullRequestWorkspace(options: PrepareWorkspaceOptions): Promise<PreparedWorkspace> {
  const runId = randomUUID()
  const runsRoot = join(options.workRoot, 'runs')
  const runDir = join(runsRoot, runId)
  const repoDir = join(runDir, 'repo')
  const cacheFile = join(options.workRoot, 'cache', `${options.repository.replaceAll('/', '__')}.alintcache`)

  await mkdir(runsRoot, { recursive: true })
  await ensureSharedNodeModules(options.workRoot, options.nodeModulesSource ?? resolve(process.cwd(), 'node_modules'))
  await mkdir(runDir, { recursive: true })

  const repoUrl = buildRepoUrl(options.serverUrl, options.repository)
  const gitAuthEnv = buildGitAuthEnv(options.serverUrl, options.token)

  try {
    await runGit(
      ['clone', '--no-tags', '--depth=1', '--single-branch', '--branch', options.baseRef, repoUrl, repoDir],
      runDir,
      { env: gitAuthEnv, redactToken: options.token, signal: options.signal },
    )

    await runGit(
      ['fetch', '--no-tags', '--depth=1', 'origin', `refs/pull/${options.pullNumber}/head`],
      repoDir,
      { env: gitAuthEnv, redactToken: options.token, signal: options.signal },
    )

    const fetchedSha = (await runGit(['rev-parse', 'FETCH_HEAD'], repoDir, { redactToken: options.token, signal: options.signal })).trim()
    if (fetchedSha !== options.headSha) {
      throw new Error(`Fetched PR head (${fetchedSha}) does not match webhook head (${options.headSha}).`)
    }

    const realRepoDir = await realpath(repoDir)
    const targets: string[] = []
    for (const file of options.changedFiles) {
      if (file.status === 'removed' || !isSafeOverlayPath(file.filename)) {
        continue
      }

      const treeEntry = (await runGit(['ls-tree', 'FETCH_HEAD', '--', file.filename], repoDir, { redactToken: options.token, signal: options.signal })).trim()
      if (!treeEntry) {
        continue
      }

      const mode = treeEntry.split(' ')[0]
      if (mode !== '100644' && mode !== '100755') {
        continue
      }

      const targetPath = resolve(repoDir, file.filename)
      if (!targetPath.startsWith(`${resolve(repoDir)}/`)) {
        continue
      }

      if (!(await hasSafeOverlayDestination(repoDir, file.filename, targetPath))) {
        continue
      }

      const blob = await runGitBuffer(['show', `FETCH_HEAD:${file.filename}`], repoDir, { redactToken: options.token, signal: options.signal })
      await mkdir(dirname(targetPath), { recursive: true })

      const realParentDir = await realpath(dirname(targetPath))
      const insideRepo = realParentDir === realRepoDir || realParentDir.startsWith(`${realRepoDir}/`)
      const fileName = file.filename.split('/').at(-1)
      if (!insideRepo || !fileName || !isSafeOverlayPath(relative(realRepoDir, join(realParentDir, fileName)))) {
        continue
      }

      await rm(targetPath, { force: true })
      await writeFile(targetPath, blob)
      targets.push(file.filename)
    }

    const workspaceCache = join(repoDir, '.alintcache')
    if (existsSync(cacheFile)) {
      await copyFile(cacheFile, workspaceCache).catch(() => {})
    }

    return {
      cleanup: async () => {
        await rm(runDir, { force: true, recursive: true })
      },
      repoDir,
      saveCache: async () => {
        if (!existsSync(workspaceCache)) {
          return
        }
        await mkdir(dirname(cacheFile), { recursive: true })
        await copyFile(workspaceCache, cacheFile).catch(() => {})
      },
      targets,
    }
  }
  catch (error) {
    await rm(runDir, { force: true, recursive: true })
    throw error
  }
}

export function redactGitSecret(text: string, token?: string): string {
  let sanitized = text
    .replaceAll(/(x-access-token:)[^@\s]+/giu, '$1[REDACTED]')
    .replaceAll(/(authorization:\s*basic\s+)\S+/giu, '$1[REDACTED]')

  if (token) {
    sanitized = sanitized.replaceAll(token, '[REDACTED]')
    const encoded = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64')
    sanitized = sanitized.replaceAll(encoded, '[REDACTED]')
  }

  return sanitized
}

function buildRepoUrl(serverUrl: string, repository: string): string {
  return `${serverUrl.replace(/\/+$/u, '')}/${repository}.git`
}

async function ensureSharedNodeModules(workRoot: string, sourceNodeModules: string): Promise<void> {
  const linkPath = join(workRoot, 'node_modules')
  if (existsSync(linkPath) || !existsSync(sourceNodeModules)) {
    return
  }

  try {
    await symlink(sourceNodeModules, linkPath, 'dir')
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw error
    }
  }
}

/** Rejects existing symlink/non-directory ancestors and existing directory targets before overlaying a file. */
async function hasSafeOverlayDestination(repoDir: string, relativePath: string, targetPath: string): Promise<boolean> {
  const segments = relativePath.split('/').filter(Boolean)
  let current = repoDir

  for (const segment of segments.slice(0, -1)) {
    current = join(current, segment)
    try {
      const stats = await lstat(current)
      if (stats.isSymbolicLink() || !stats.isDirectory()) {
        return false
      }
    }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        break
      }
      throw error
    }
  }

  try {
    const targetStats = await lstat(targetPath)
    if (targetStats.isDirectory()) {
      return false
    }
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
  }

  return true
}

async function runGit(args: readonly string[], cwd: string, options: RunGitOptions = {}): Promise<string> {
  const result = await x('git', [...args], {
    nodeOptions: { cwd, env: options.env },
    signal: options.signal,
  })
  if (result.exitCode !== 0) {
    const detail = redactGitSecret(result.stderr || result.stdout, options.redactToken)
    throw new Error(`git ${args[0]} failed with exit code ${result.exitCode}: ${detail}`)
  }
  return result.stdout
}

async function runGitBuffer(args: readonly string[], cwd: string, options: RunGitOptions = {}): Promise<Buffer> {
  const result = await x('git', [...args], {
    nodeOptions: { cwd, env: options.env },
    signal: options.signal,
  })
  if (result.exitCode !== 0) {
    const detail = redactGitSecret(result.stderr || result.stdout, options.redactToken)
    throw new Error(`git ${args[0]} failed with exit code ${result.exitCode}: ${detail}`)
  }
  return Buffer.from(result.stdout, 'utf8')
}
