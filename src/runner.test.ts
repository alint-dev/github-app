import type { App } from 'octokit'

import { describe, expect, it, vi } from 'vitest'

import { loadConfig } from './config'
import { MemoryProviderStore } from './provider-store'
import { MemoryRunStore } from './run-store'
import { PullRequestRunner } from './runner'
import { preparePullRequestWorkspace } from './workspace'

vi.mock('./workspace', () => ({
  hasAlintConfig: () => true,
  preparePullRequestWorkspace: vi.fn(),
}))

const job = { baseRef: 'main', headSha: 'abc', installationId: 1, pullNumber: 2, repository: 'acme/api' }

function makeRunner() {
  const config = loadConfig({ ALINT_API_KEY: 'test', ALINT_PROVIDER_ENDPOINT: 'https://example.com' })
  const store = new MemoryRunStore()
  const create = vi.fn().mockResolvedValue({ data: { id: 42 } })
  const update = vi.fn()
  const githubApp = {
    getInstallationOctokit: async () => ({
      auth: async () => ({ token: 'test' }),
      paginate: async () => [],
      rest: { checks: { create, update }, issues: {}, pulls: {} },
    }),
  } as unknown as App
  const runner = new PullRequestRunner(config, githubApp, new MemoryProviderStore(config.encryptionKey), store)
  return { create, runner, store, update }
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
})
