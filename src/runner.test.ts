import type { App } from 'octokit'

import { setImmediate } from 'node:timers/promises'

import { describe, expect, it, vi } from 'vitest'

import { loadConfig } from './config'
import { summaryMarker } from './findings'
import { MemoryProviderStore } from './provider-store'
import { MemoryRunStore } from './run-store'
import { PullRequestRunner } from './runner'
import { hasAlintConfig, preparePullRequestWorkspace } from './workspace'

vi.mock('./workspace', () => ({
  hasAlintConfig: vi.fn(() => true),
  preparePullRequestWorkspace: vi.fn(),
}))

const job = { baseRef: 'main', headSha: 'abc', installationId: 1, pullNumber: 2, repository: 'acme/api' }

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function makeRunner(overrides: {
  configEnv?: NodeJS.ProcessEnv
  getInstallationOctokit?: () => Promise<unknown>
  listComments?: () => Promise<unknown[]>
} = {}) {
  const config = loadConfig(overrides.configEnv ?? { ALINT_API_KEY: 'test', ALINT_PROVIDER_ENDPOINT: 'https://example.com' })
  const store = new MemoryRunStore()
  const create = vi.fn().mockResolvedValue({ data: { id: 42 } })
  const update = vi.fn()
  const listComments = vi.fn()
  const updateComment = vi.fn()
  const paginate = vi.fn(async (endpoint: unknown) => {
    if (endpoint === listComments && overrides.listComments) {
      return await overrides.listComments()
    }
    return []
  })
  const defaultOctokit = {
    auth: async () => ({ token: 'test' }),
    paginate,
    rest: { checks: { create, update }, issues: { listComments, updateComment }, pulls: { listFiles: vi.fn() } },
  }
  const githubApp = {
    getInstallationOctokit: overrides.getInstallationOctokit ?? (async () => defaultOctokit),
  } as unknown as App
  const runner = new PullRequestRunner(config, githubApp, new MemoryProviderStore(config.encryptionKey), store)
  return { create, defaultOctokit, runner, store, update, updateComment }
}

describe('pull request runner', () => {
  it('records a failure when GitHub rejects check creation', async () => {
    const { create, runner, store, update } = makeRunner()
    create.mockRejectedValueOnce(new Error('Check creation failed'))
    const id = runner.enqueue(job)

    await vi.waitFor(async () => {
      expect(await store.get(id)).toMatchObject({
        conclusion: 'failure',
        error: 'Check creation failed',
        finishedAt: expect.any(String),
        status: 'failed',
      })
    })
    expect(update).not.toHaveBeenCalled()
  })

  it('closes the old check when workspace preparation resolves after supersession', async () => {
    vi.mocked(hasAlintConfig).mockReturnValue(true)
    const { create, runner, store, update } = makeRunner()
    create.mockResolvedValueOnce({ data: { id: 41 } })
    const workspace = { cleanup: async () => {}, repoDir: '/repo', saveCache: async () => {}, targets: [] }
    vi.mocked(preparePullRequestWorkspace).mockImplementationOnce(async () => {
      runner.enqueue({ ...job, headSha: 'def' })
      return workspace
    }).mockResolvedValueOnce(workspace)

    const id = runner.enqueue(job)

    await vi.waitFor(async () => {
      expect(await store.get(id)).toMatchObject({
        conclusion: 'neutral',
        finishedAt: expect.any(String),
        status: 'superseded',
      })
      expect(update).toHaveBeenCalledWith(expect.objectContaining({
        check_run_id: 41,
        conclusion: 'neutral',
        status: 'completed',
      }))
    })
  })

  it('skips creating a check run when superseded before GitHub check creation', async () => {
    vi.mocked(hasAlintConfig).mockReturnValue(true)
    const firstGate = gate()
    let calls = 0
    const workspace = { cleanup: async () => {}, repoDir: '/repo', saveCache: async () => {}, targets: [] }
    vi.mocked(preparePullRequestWorkspace).mockResolvedValue(workspace)

    const { create, defaultOctokit, runner, store } = makeRunner({
      getInstallationOctokit: async () => {
        calls += 1
        if (calls === 1) {
          await firstGate.promise
        }
        return defaultOctokit
      },
    })

    const firstId = runner.enqueue(job)
    await vi.waitFor(() => {
      expect(calls).toBe(1)
    })

    const secondId = runner.enqueue({ ...job, headSha: 'def' })
    firstGate.resolve()

    await vi.waitFor(async () => {
      expect(await store.get(firstId)).toMatchObject({ status: 'superseded', title: 'Superseded' })
      expect(await store.get(secondId)).toMatchObject({ status: 'completed' })
    })
    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ head_sha: 'def' }))
  })

  it('marks a superseded run as superseded even when no provider is configured', async () => {
    const { create, runner, store, update } = makeRunner({ configEnv: {} })
    let triggerSupersede = true
    create.mockImplementation(async () => {
      if (triggerSupersede) {
        triggerSupersede = false
        runner.enqueue({ ...job, headSha: 'def' })
        return { data: { id: 51 } }
      }
      return { data: { id: 52 } }
    })

    const firstId = runner.enqueue(job)

    await vi.waitFor(async () => {
      expect(await store.get(firstId)).toMatchObject({
        conclusion: 'neutral',
        status: 'superseded',
        title: 'Superseded',
      })
      expect(update).toHaveBeenCalledWith(expect.objectContaining({
        check_run_id: 51,
        conclusion: 'neutral',
        output: expect.objectContaining({ title: 'Superseded' }),
        status: 'completed',
      }))
    })
  })

  it.each(['pagination', 'write'])('preserves the newest summary when superseded during %s', async (stage) => {
    const entered = gate()
    const release = gate()
    const writes: string[] = []
    const pause = async () => {
      entered.resolve()
      await release.promise
    }
    const listComments = vi.fn(async () => [{ body: summaryMarker, id: 1 }])
    if (stage === 'pagination') {
      listComments.mockImplementationOnce(async () => {
        await pause()
        return [{ body: summaryMarker, id: 1 }]
      })
    }

    const { create, runner, store, update, updateComment } = makeRunner({ listComments })
    create.mockResolvedValueOnce({ data: { id: 40 } }).mockResolvedValueOnce({ data: { id: 41 } })
    updateComment.mockImplementation(async ({ body }: { body: string }) => {
      if (stage === 'write' && body.includes('`abc`'))
        await pause()
      writes.push(body)
    })
    vi.mocked(preparePullRequestWorkspace).mockResolvedValue({
      cleanup: async () => {},
      repoDir: '/repo',
      saveCache: async () => {},
      targets: [],
    })

    runner.enqueue(job)
    await entered.promise
    // The runner saves its result just before joining the publication queue.
    for (const headSha of ['def', 'ghi']) {
      const id = runner.enqueue({ ...job, headSha })
      await setImmediate()
      expect(await store.get(id)).toMatchObject({ status: 'completed' })
    }
    expect(update).toHaveBeenCalledTimes(1)
    expect(listComments).toHaveBeenCalledTimes(1)
    release.resolve()

    await vi.waitFor(() => {
      expect(writes).toEqual(stage === 'write'
        ? [expect.stringContaining('`abc`'), expect.stringContaining('`ghi`')]
        : [expect.stringContaining('`ghi`')])
      expect(listComments).toHaveBeenCalledTimes(2)
      expect(update).toHaveBeenCalledWith(expect.objectContaining({ check_run_id: 41, conclusion: 'neutral' }))
      expect(update).not.toHaveBeenCalledWith(expect.objectContaining({ check_run_id: 41, conclusion: 'success' }))
    })
  })

  it('does not overwrite a completed check run if summary comment publishing fails', async () => {
    vi.mocked(hasAlintConfig).mockReturnValue(true)
    const workspace = { cleanup: async () => {}, repoDir: '/repo', saveCache: async () => {}, targets: [] }
    vi.mocked(preparePullRequestWorkspace).mockResolvedValueOnce(workspace)

    const { runner, store, update } = makeRunner({
      listComments: async () => {
        throw new Error('GitHub comments API transient 502')
      },
    })

    const id = runner.enqueue(job)

    await vi.waitFor(async () => {
      expect(await store.get(id)).toMatchObject({
        conclusion: 'success',
        status: 'completed',
        title: 'No findings',
      })
    })
    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      check_run_id: 42,
      conclusion: 'success',
      status: 'completed',
    }))
  })
})
