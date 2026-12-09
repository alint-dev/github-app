import type { AppConfig } from './config'
import type { PullRequestJob } from './runner'

import { createHmac, generateKeyPairSync } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { createApp, registerWebhookHandlers } from './app'
import { createGitHubApp } from './github'

function makeTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { format: 'pem', type: 'pkcs1' },
    publicKeyEncoding: { format: 'pem', type: 'spki' },
  })

  return {
    alintCommand: 'alint',
    apiKey: 'test-key',
    appBaseUrl: 'https://alint.example.com',
    checkName: 'alint',
    encryptionKey: 'webhook-secret',
    github: {
      appId: '42',
      appSlug: 'alint-dev',
      clientId: 'Iv1.testclient',
      clientSecret: 'test-client-secret',
      privateKey,
      webhookSecret: 'webhook-secret',
    },
    githubApiUrl: 'https://api.github.com',
    githubServerUrl: 'https://github.com',
    host: '0.0.0.0',
    port: 3000,
    providerEndpoint: 'https://example.com/v1',
    providerModel: 'qwen/qwen4-35b-a3b',
    sessionSecret: 'webhook-secret',
    workRoot: '/tmp/alint-test',
    ...overrides,
  }
}

function sign(body: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
}

describe('createApp', () => {
  it('serves setup mode when GitHub credentials are missing', async () => {
    const config = makeTestConfig({ github: undefined, sessionSecret: undefined })
    const app = createApp(config)

    const health = await app.request('/healthz')
    expect(health.status).toBe(200)
    expect(await health.json()).toEqual({ configured: false, database: false, oauthEnabled: false, ok: true })

    const manifest = await app.request('/api/manifest')
    expect(manifest.status).toBe(200)
    expect(await manifest.json()).toMatchObject({
      actionUrl: 'https://github.com/settings/apps/new',
    })
  })

  it('starts the OAuth login redirect with a state cookie', async () => {
    const config = makeTestConfig()
    const githubApp = createGitHubApp(config.github!, config)
    const app = createApp(config, { githubApp })

    const res = await app.request('/auth/login')
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toContain('https://github.com/login/oauth/authorize')
    expect(res.headers.get('location')).toContain('client_id=Iv1.testclient')
    expect(res.headers.get('set-cookie')).toContain('alint_oauth_state=')
  })

  it('rejects webhooks with invalid signature via octokit', async () => {
    const config = makeTestConfig()
    const githubApp = createGitHubApp(config.github!, config)
    const app = createApp(config, { githubApp })

    const res = await app.request('/webhooks/github', {
      body: '{}',
      headers: {
        'x-github-delivery': 'delivery-1',
        'x-github-event': 'pull_request',
        'x-hub-signature-256': 'sha256=invalid',
      },
      method: 'POST',
    })

    expect(res.status).toBe(401)
  })

  it('verifies and dispatches pull_request.opened via octokit webhooks', async () => {
    const config = makeTestConfig()
    const githubApp = createGitHubApp(config.github!, config)
    const jobs: PullRequestJob[] = []
    const runner = {
      enqueue: (job: PullRequestJob) => {
        jobs.push(job)
        return 'run-1'
      },
      getRun: () => undefined,
      listRuns: () => [],
    }
    registerWebhookHandlers(githubApp, runner)
    const app = createApp(config, { githubApp, runner })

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
        'x-github-delivery': 'delivery-2',
        'x-github-event': 'pull_request',
        'x-hub-signature-256': sign(body, config.github!.webhookSecret),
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
})
