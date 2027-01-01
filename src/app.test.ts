import type { AppConfig } from './config'
import type { PullRequestJob } from './runner'

import { createHmac, generateKeyPairSync } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { createApp, registerWebhookHandlers } from './app'
import { createGitHubApp } from './github'
import { sealSession } from './session'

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
      appSlug: 'alint-ci',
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

  describe('app installation URL resolution', () => {
    it('overrides a stale GITHUB_APP_SLUG with live GET /app metadata in /api/status and /api/me', async () => {
      const config = makeTestConfig({
        github: {
          ...makeTestConfig().github!,
          appSlug: 'alint-dev-app',
        },
      })
      const githubApp = createGitHubApp(config.github!, config)
      let getAuthenticatedCalls = 0
      githubApp.octokit.rest.apps.getAuthenticated = (async () => {
        getAuthenticatedCalls += 1
        return {
          data: {
            html_url: 'https://github.com/apps/alint-ci',
            slug: 'alint-ci',
          },
        }
      }) as unknown as typeof githubApp.octokit.rest.apps.getAuthenticated

      const access = {
        canManageOwner: async () => false,
        canManageRepo: async () => false,
        resolve: async () => ({ owners: [] }),
      }
      const app = createApp(config, { access, githubApp })

      const statusRes = await app.request('/api/status')
      expect(statusRes.status).toBe(200)
      expect(await statusRes.json()).toMatchObject({
        appSlug: 'alint-ci',
        installUrl: 'https://github.com/apps/alint-ci/installations/new',
      })

      const cookie = `alint_session=${sealSession({ login: 'neko', token: 'ghu_test', userId: 1 }, config.sessionSecret!)}`
      const meRes = await app.request('/api/me', { headers: { cookie } })
      expect(meRes.status).toBe(200)
      expect(await meRes.json()).toMatchObject({
        installUrl: 'https://github.com/apps/alint-ci/installations/new',
      })
      expect(getAuthenticatedCalls).toBe(1)
    })

    it('resolves installUrl from GET /app even when GITHUB_APP_SLUG is unset', async () => {
      const base = makeTestConfig()
      const config = makeTestConfig({
        github: {
          ...base.github!,
          appSlug: undefined,
        },
      })
      const githubApp = createGitHubApp(config.github!, config)
      githubApp.octokit.rest.apps.getAuthenticated = (async () => ({
        data: {
          html_url: 'https://github.com/apps/alint-ci/',
          slug: 'alint-ci',
        },
      })) as unknown as typeof githubApp.octokit.rest.apps.getAuthenticated

      const app = createApp(config, { githubApp })
      const statusRes = await app.request('/api/status')
      expect(statusRes.status).toBe(200)
      expect(await statusRes.json()).toMatchObject({
        appSlug: 'alint-ci',
        installUrl: 'https://github.com/apps/alint-ci/installations/new',
      })
    })

    it('falls back to GITHUB_APP_SLUG when GET /app fails', async () => {
      const config = makeTestConfig()
      const githubApp = createGitHubApp(config.github!, config)
      githubApp.octokit.rest.apps.getAuthenticated = (async () => {
        throw new Error('GitHub API unreachable')
      }) as unknown as typeof githubApp.octokit.rest.apps.getAuthenticated

      const app = createApp(config, { githubApp })
      const statusRes = await app.request('/api/status')
      expect(statusRes.status).toBe(200)
      expect(await statusRes.json()).toMatchObject({
        appSlug: 'alint-ci',
        installUrl: 'https://github.com/apps/alint-ci/installations/new',
      })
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

  describe('oauth callback', () => {
    it('redirects setup_action=request callbacks to the dashboard notice without minting a session', async () => {
      const config = makeTestConfig()
      const githubApp = createGitHubApp(config.github!, config)
      const app = createApp(config, { githubApp })

      const res = await app.request('/auth/callback?code=req-code&setup_action=request')
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toBe('/dashboard?setup_action=request')
      expect(res.headers.get('set-cookie')).toBeNull()
    })

    it('redirects setup_action=install callbacks to /auth/login when unauthenticated', async () => {
      const config = makeTestConfig()
      const githubApp = createGitHubApp(config.github!, config)
      const app = createApp(config, { githubApp })

      const res = await app.request('/auth/callback?code=inst-code&installation_id=99&setup_action=install')
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toBe('/auth/login')
      expect(res.headers.get('set-cookie')).toBeNull()
    })

    it('redirects setup_action=update callbacks to /dashboard when already signed in', async () => {
      const config = makeTestConfig()
      const githubApp = createGitHubApp(config.github!, config)
      const app = createApp(config, { githubApp })
      const cookie = `alint_session=${sealSession({ login: 'neko', token: 'ghu_test', userId: 1 }, config.sessionSecret!)}`

      const res = await app.request('/auth/callback?code=upd-code&installation_id=99&setup_action=update', {
        headers: { cookie },
      })
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toBe('/dashboard')
    })

    it('rejects plain callbacks missing OAuth state', async () => {
      const config = makeTestConfig()
      const githubApp = createGitHubApp(config.github!, config)
      const app = createApp(config, { githubApp })

      const res = await app.request('/auth/callback?code=plain-code')
      expect(res.status).toBe(400)
      expect(await res.text()).toBe('Invalid OAuth state or missing code.')
    })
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
    }
    registerWebhookHandlers(githubApp, runner)
    const app = createApp(config, { githubApp })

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

  describe('re-run requests', () => {
    const pull = (number: number, sha: string, state = 'open') => ({
      base: { ref: 'main' },
      head: { ref: `feat/${number}`, sha },
      number,
      state,
      title: `PR ${number}`,
      user: { login: 'neko' },
    })
    const pulls = { 7: pull(7, 'sha-current'), 8: pull(8, 'sha-newer'), 9: pull(9, 'sha-fork') }

    function setup() {
      const config = makeTestConfig()
      const githubApp = createGitHubApp(config.github!, config)
      githubApp.getInstallationOctokit = (async () => ({
        paginate: async () => Object.values(pulls),
        rest: { pulls: { get: async ({ pull_number }: { pull_number: 7 | 8 | 9 }) => ({ data: pulls[pull_number] }), list: () => {} } },
      })) as unknown as typeof githubApp.getInstallationOctokit
      const jobs: PullRequestJob[] = []
      registerWebhookHandlers(githubApp, { enqueue: (job) => {
        jobs.push(job)
        return 'run'
      } })
      const app = createApp(config, { githubApp })
      const deliver = (event: string, payload: unknown) => {
        const body = JSON.stringify(payload)
        return app.request('/webhooks/github', {
          body,
          headers: {
            'content-type': 'application/json',
            'x-github-delivery': `delivery-${event}`,
            'x-github-event': event,
            'x-hub-signature-256': sign(body, config.github!.webhookSecret),
          },
          method: 'POST',
        })
      }
      return { deliver, jobs }
    }

    const repository = { full_name: 'moeru-ai/airi', name: 'airi', owner: { login: 'moeru-ai' } }

    it('re-runs the pull request behind a re-requested check run', async () => {
      const { deliver, jobs } = setup()
      const res = await deliver('check_run', {
        action: 'rerequested',
        check_run: { head_sha: 'sha-current', pull_requests: [{ number: 7 }] },
        installation: { id: 99 },
        repository,
      })
      expect(res.status).toBe(202)
      expect(jobs).toEqual([{
        baseRef: 'main',
        headRef: 'feat/7',
        headSha: 'sha-current',
        installationId: 99,
        pullAuthor: 'neko',
        pullNumber: 7,
        pullTitle: 'PR 7',
        repository: 'moeru-ai/airi',
      }])
    })

    it('ignores a re-run of a commit the pull request has moved past', async () => {
      const { deliver, jobs } = setup()
      await deliver('check_run', {
        action: 'rerequested',
        check_run: { head_sha: 'sha-old', pull_requests: [{ number: 8 }] },
        installation: { id: 99 },
        repository,
      })
      expect(jobs).toEqual([])
    })

    it('finds fork pull requests by head SHA when the suite lists none', async () => {
      const { deliver, jobs } = setup()
      await deliver('check_suite', {
        action: 'rerequested',
        check_suite: { head_sha: 'sha-fork', pull_requests: [] },
        installation: { id: 99 },
        repository,
      })
      expect(jobs.map(job => job.pullNumber)).toEqual([9])
    })
  })
})
