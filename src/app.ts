import type { App } from 'octokit'

import type { AppConfig } from './config'
import type { PullRequestJob, RunRecord } from './runner'

import process from 'node:process'

import { Buffer } from 'node:buffer'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { join, relative, resolve } from 'pathe'
import { number, object, optional, parse, string } from 'valibot'

import { createOAuthState, sealSession, unsealSession, verifyOAuthState } from './session'

export interface EnqueueRunner {
  enqueue: (job: PullRequestJob) => string
  getRun: (id: string) => RunRecord | undefined
  listRuns: (repositories?: ReadonlySet<string>) => RunRecord[]
}

export interface InstallationSummary {
  accountLogin: string
  htmlUrl: string
  id: number
  repositories: string[]
}

interface SetupResultEntry {
  appUrl: string
  envSnippet: string
  expiresAt: number
  slug: string
}

const sessionCookieName = 'alint_session'
const stateCookieName = 'alint_oauth_state'
const setupResultTtlMs = 5 * 60 * 1000

const manifestConversionSchema = object({
  client_id: string(),
  client_secret: string(),
  html_url: string(),
  id: number(),
  pem: string(),
  slug: string(),
  webhook_secret: optional(string()),
})

export function createApp(
  config: AppConfig,
  deps: { githubApp?: App, runner?: EnqueueRunner, webDistDir?: string } = {},
): Hono {
  const app = new Hono()
  const { githubApp, runner } = deps
  const webDistDir = deps.webDistDir ?? resolve(process.cwd(), 'dist/web')
  const setupResults = new Map<string, SetupResultEntry>()

  const oauthEnabled = Boolean(githubApp && config.github?.clientId && config.github?.clientSecret && config.sessionSecret)
  const installUrl = config.github?.appSlug
    ? `${config.githubServerUrl}/apps/${config.github.appSlug}/installations/new`
    : undefined

  app.get('/healthz', c => c.json({
    configured: Boolean(githubApp),
    oauthEnabled,
    ok: true,
  }))

  app.get('/api/status', (c) => {
    const session = config.sessionSecret
      ? unsealSession(getCookie(c, sessionCookieName), config.sessionSecret)
      : undefined
    const baseUrl = config.appBaseUrl ?? new URL(c.req.url).origin

    return c.json({
      appSlug: config.github?.appSlug ?? null,
      baseUrl,
      configured: Boolean(githubApp),
      githubServerUrl: config.githubServerUrl,
      installUrl: installUrl ?? null,
      oauthEnabled,
      user: session ? { login: session.login } : null,
    })
  })

  app.get('/api/manifest', (c) => {
    const baseUrl = config.appBaseUrl ?? new URL(c.req.url).origin
    const manifest = {
      callback_url: `${baseUrl}/auth/callback`,
      default_events: ['pull_request'],
      default_permissions: {
        checks: 'write',
        contents: 'read',
        pull_requests: 'write',
      },
      hook_attributes: {
        active: true,
        url: `${baseUrl}/webhooks/github`,
      },
      name: 'alint',
      public: true,
      redirect_url: `${baseUrl}/setup/callback`,
      request_oauth_on_install: true,
      setup_url: `${baseUrl}/dashboard`,
      url: baseUrl,
    }

    return c.json({
      actionUrl: `${config.githubServerUrl}/settings/apps/new`,
      baseUrl,
      githubServerUrl: config.githubServerUrl,
      manifest,
    })
  })

  app.get('/setup/callback', async (c) => {
    const code = c.req.query('code')
    if (!code) {
      return c.text('Missing manifest code.', 400)
    }

    const response = await fetch(`${config.githubApiUrl}/app-manifests/${encodeURIComponent(code)}/conversions`, {
      headers: {
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      method: 'POST',
    })

    if (!response.ok) {
      return c.text(`GitHub manifest conversion failed (${response.status}): ${await response.text()}`, 502)
    }

    const converted = parse(manifestConversionSchema, await response.json())
    const baseUrl = config.appBaseUrl ?? new URL(c.req.url).origin
    const pemBase64 = Buffer.from(converted.pem, 'utf8').toString('base64')
    const envSnippet = [
      `APP_BASE_URL=${baseUrl}`,
      `GITHUB_APP_ID=${converted.id}`,
      `GITHUB_APP_SLUG=${converted.slug}`,
      `GITHUB_CLIENT_ID=${converted.client_id}`,
      `GITHUB_CLIENT_SECRET=${converted.client_secret}`,
      `GITHUB_WEBHOOK_SECRET=${converted.webhook_secret ?? ''}`,
      `GITHUB_PRIVATE_KEY=${pemBase64}`,
    ].join('\n')

    const token = randomBytes(18).toString('base64url')
    setupResults.set(token, {
      appUrl: converted.html_url,
      envSnippet,
      expiresAt: Date.now() + setupResultTtlMs,
      slug: converted.slug,
    })

    return c.redirect(`/setup/done?token=${encodeURIComponent(token)}`)
  })

  app.get('/api/setup-result/:token', (c) => {
    const token = c.req.param('token')
    const entry = setupResults.get(token)
    if (!entry || entry.expiresAt < Date.now()) {
      setupResults.delete(token)
      return c.json({ error: 'Setup result not found or expired.' }, 404)
    }

    return c.json({
      appUrl: entry.appUrl,
      envSnippet: entry.envSnippet,
      slug: entry.slug,
    })
  })

  app.get('/auth/login', (c) => {
    if (!oauthEnabled || !githubApp) {
      return c.text('GitHub OAuth is not configured.', 503)
    }

    const state = createOAuthState()
    const baseUrl = config.appBaseUrl ?? new URL(c.req.url).origin
    const isSecure = baseUrl.startsWith('https://')

    setCookie(c, stateCookieName, state, {
      httpOnly: true,
      maxAge: 600,
      path: '/',
      sameSite: 'Lax',
      secure: isSecure,
    })

    const { url } = githubApp.oauth.getWebFlowAuthorizationUrl({
      redirectUrl: `${baseUrl}/auth/callback`,
      state,
    })

    return c.redirect(url)
  })

  app.get('/auth/callback', async (c) => {
    if (!oauthEnabled || !githubApp || !config.sessionSecret) {
      return c.text('GitHub OAuth is not configured.', 503)
    }

    const code = c.req.query('code')
    const state = c.req.query('state')
    const expectedState = getCookie(c, stateCookieName)
    deleteCookie(c, stateCookieName, { path: '/' })

    if (!code || !verifyOAuthState(expectedState, state)) {
      return c.text('Invalid OAuth state or missing code.', 400)
    }

    const { authentication } = await githubApp.oauth.createToken({ code })
    const userOctokit = await githubApp.oauth.getUserOctokit({ token: authentication.token })
    const { data: user } = await userOctokit.rest.users.getAuthenticated()

    const baseUrl = config.appBaseUrl ?? new URL(c.req.url).origin
    setCookie(c, sessionCookieName, sealSession({ login: user.login, token: authentication.token }, config.sessionSecret), {
      httpOnly: true,
      maxAge: 60 * 60 * 8,
      path: '/',
      sameSite: 'Lax',
      secure: baseUrl.startsWith('https://'),
    })

    return c.redirect('/dashboard')
  })

  app.post('/auth/logout', (c) => {
    deleteCookie(c, sessionCookieName, { path: '/' })
    return c.redirect('/')
  })

  app.get('/api/dashboard', async (c) => {
    if (!oauthEnabled || !githubApp || !config.sessionSecret) {
      return c.json({ error: 'GitHub OAuth is not configured.' }, 503)
    }

    const session = unsealSession(getCookie(c, sessionCookieName), config.sessionSecret)
    if (!session) {
      return c.json({ error: 'Unauthorized' }, 401)
    }

    try {
      const userOctokit = await githubApp.oauth.getUserOctokit({ token: session.token })
      const { data: installationsData } = await userOctokit.rest.apps.listInstallationsForAuthenticatedUser({ per_page: 50 })

      const installations: InstallationSummary[] = []
      const allowedRepos = new Set<string>()

      for (const installation of installationsData.installations) {
        const { data: reposData } = await userOctokit.rest.apps.listInstallationReposForAuthenticatedUser({
          installation_id: installation.id,
          per_page: 100,
        })
        const repositories = reposData.repositories.map(repo => repo.full_name)
        for (const repo of repositories) {
          allowedRepos.add(repo)
        }

        const accountLogin = installation.account && 'login' in installation.account && installation.account.login
          ? installation.account.login
          : String(installation.id)

        installations.push({
          accountLogin,
          htmlUrl: installation.html_url,
          id: installation.id,
          repositories,
        })
      }

      return c.json({
        installations,
        installUrl: installUrl ?? null,
        login: session.login,
        runs: runner ? runner.listRuns(allowedRepos) : [],
        serverUrl: config.githubServerUrl,
      })
    }
    catch {
      deleteCookie(c, sessionCookieName, { path: '/' })
      return c.json({ error: 'Session expired' }, 401)
    }
  })

  app.get('/api/runs/:id', (c) => {
    const run = runner?.getRun(c.req.param('id'))
    if (!run) {
      return c.json({ error: 'Run not found.' }, 404)
    }

    return c.json({
      run,
      serverUrl: config.githubServerUrl,
    })
  })

  app.post('/webhooks/github', async (c) => {
    if (!githubApp) {
      return c.json({ error: 'GitHub App is not configured. Open /setup first.' }, 503)
    }

    const id = c.req.header('x-github-delivery')
    const name = c.req.header('x-github-event')
    const signature = c.req.header('x-hub-signature-256')
    const payload = await c.req.text()

    if (!id || !name || !signature) {
      return c.json({ error: 'Missing required GitHub webhook headers.' }, 400)
    }

    try {
      await githubApp.webhooks.verifyAndReceive({
        id,
        name: name as Parameters<App['webhooks']['verifyAndReceive']>[0]['name'],
        payload,
        signature,
      })

      return c.json({ accepted: true, delivery: id, event: name }, 202)
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const status = message.toLowerCase().includes('signature') ? 401 : 500
      return c.json({ error: message }, status)
    }
  })

  const relativeWebRoot = relative(process.cwd(), webDistDir)
  app.use('/assets/*', serveStatic({ root: relativeWebRoot }))

  app.get('*', async (c) => {
    const indexPath = join(webDistDir, 'index.html')
    if (!existsSync(indexPath)) {
      return c.text('Web UI not built. Run `pnpm build:web` first.', 503)
    }
    const html = await readFile(indexPath, 'utf8')
    return c.html(html)
  })

  return app
}

export function registerWebhookHandlers(githubApp: App, runner: EnqueueRunner): void {
  githubApp.webhooks.on(
    ['pull_request.opened', 'pull_request.synchronize', 'pull_request.reopened'],
    ({ payload }) => {
      if (!payload.installation?.id) {
        return
      }

      runner.enqueue({
        baseRef: payload.pull_request.base.ref,
        headSha: payload.pull_request.head.sha,
        installationId: payload.installation.id,
        pullNumber: payload.pull_request.number,
        repository: payload.repository.full_name,
      })
    },
  )
}
