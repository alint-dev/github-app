import type { PullRequestJob } from './runner'

import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { createApp } from './app'

function sign(body: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
}

describe('createApp', () => {
  const secret = 'webhook-secret'

  it('responds to healthz', async () => {
    const app = createApp({ webhookSecret: secret }, { enqueue: () => {} })
    const res = await app.request('/healthz')

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })

  it('rejects requests with invalid signature', async () => {
    const app = createApp({ webhookSecret: secret }, { enqueue: () => {} })
    const res = await app.request('/webhooks/github', {
      body: '{}',
      headers: {
        'x-github-event': 'ping',
        'x-hub-signature-256': 'sha256=invalid',
      },
      method: 'POST',
    })

    expect(res.status).toBe(401)
  })

  it('enqueues pull_request opened events and returns 202', async () => {
    const jobs: PullRequestJob[] = []
    const app = createApp({ webhookSecret: secret }, { enqueue: job => jobs.push(job) })
    const body = JSON.stringify({
      action: 'opened',
      installation: { id: 99 },
      pull_request: {
        base: { ref: 'main' },
        head: { sha: 'abcdef1234567890' },
        number: 3761,
      },
      repository: { full_name: 'moeru-ai/airi' },
    })

    const res = await app.request('/webhooks/github', {
      body,
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-hub-signature-256': sign(body, secret),
      },
      method: 'POST',
    })

    expect(res.status).toBe(202)
    expect(jobs).toEqual([
      {
        baseRef: 'main',
        headSha: 'abcdef1234567890',
        installationId: 99,
        pullNumber: 3761,
        repository: 'moeru-ai/airi',
      },
    ])
  })

  it('ignores closed pull_request events', async () => {
    const jobs: PullRequestJob[] = []
    const app = createApp({ webhookSecret: secret }, { enqueue: job => jobs.push(job) })
    const body = JSON.stringify({
      action: 'closed',
      installation: { id: 99 },
      pull_request: {
        base: { ref: 'main' },
        head: { sha: 'abcdef1234567890' },
        number: 3761,
      },
      repository: { full_name: 'moeru-ai/airi' },
    })

    const res = await app.request('/webhooks/github', {
      body,
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-hub-signature-256': sign(body, secret),
      },
      method: 'POST',
    })

    expect(res.status).toBe(200)
    expect(jobs).toHaveLength(0)
  })
})
