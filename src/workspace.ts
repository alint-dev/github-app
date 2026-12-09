import type { ChangedFile } from './changes'

import process from 'node:process'

import { Buffer } from 'node:buffer'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, rm, symlink, writeFile } from 'node:fs/promises'

import { dirname, join, resolve } from 'pathe'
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
  /^\.github(?:\/|$)/u,
  /(?:^|\/)node_modules(?:\/|$)/u,
]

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

  const cloneUrl = buildAuthenticatedRepoUrl(options.serverUrl, options.repository, options.token)

  try {
    await runGit(
      ['clone', '--no-tags', '--depth=1', '--single-branch', '--branch', options.baseRef, cloneUrl, repoDir],
      runDir,
      options.signal,
    )

    await runGit(
      ['fetch', '--no-tags', '--depth=1', 'origin', `refs/pull/${options.pullNumber}/head`],
      repoDir,
      options.signal,
    )

    const fetchedSha = (await runGit(['rev-parse', 'FETCH_HEAD'], repoDir, options.signal)).trim()
    if (fetchedSha !== options.headSha) {
      throw new Error(`Fetched PR head (${fetchedSha}) does not match webhook head (${options.headSha}).`)
    }

    const targets: string[] = []
    for (const file of options.changedFiles) {
      if (file.status === 'removed' || !isSafeOverlayPath(file.filename)) {
        continue
      }

      const treeEntry = (await runGit(['ls-tree', 'FETCH_HEAD', '--', file.filename], repoDir, options.signal)).trim()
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

      const blob = await runGitBuffer(['show', `FETCH_HEAD:${file.filename}`], repoDir, options.signal)
      await mkdir(dirname(targetPath), { recursive: true })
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

function buildAuthenticatedRepoUrl(serverUrl: string, repository: string, token: string): string {
  const url = new URL(`${serverUrl}/${repository}.git`)
  url.username = 'x-access-token'
  url.password = token
  return url.toString()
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

async function runGit(args: readonly string[], cwd: string, signal?: AbortSignal): Promise<string> {
  const result = await x('git', [...args], { nodeOptions: { cwd }, signal })
  if (result.exitCode !== 0) {
    throw new Error(`git ${args[0]} failed with exit code ${result.exitCode}: ${result.stderr || result.stdout}`)
  }
  return result.stdout
}

async function runGitBuffer(args: readonly string[], cwd: string, signal?: AbortSignal): Promise<Buffer> {
  const result = await x('git', [...args], { nodeOptions: { cwd }, signal })
  if (result.exitCode !== 0) {
    throw new Error(`git ${args[0]} failed with exit code ${result.exitCode}: ${result.stderr || result.stdout}`)
  }
  return Buffer.from(result.stdout, 'utf8')
}
