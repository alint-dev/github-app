import type { App } from 'octokit'

import type { AppConfig } from './config'
import type { InstallationSummary } from './pages'
import type { PullRequestJob, RunRecord } from './runner'

import { Buffer } from 'node:buffer'

import { Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { number, object, optional, parse, string } from 'valibot'

import { renderDashboardPage, renderHomePage, renderRunDetailPage, renderSetupPage, renderSetupResultPage } from './pages'
import { createOAuthState, sealSession, unsealSession, verifyOAuthState } from './session'

export interface EnqueueRunner {
  enqueue: (job: PullRequestJob) => string
  getRun: (id: string) => RunRecord | undefined
  listRuns: (repositories?: ReadonlySet<string>) => RunRecord[]
}

const sessionCookieName = 'alint_session'
const stateCookieName = 'alint_oauth_state'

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
  deps: { githubApp?: App, runner?: EnqueueRunner } = {},
): Hono {
  const app = new Hono()
  const { githubApp, runner } = deps
  const oauthEnabled = Boolean(githubApp && config.github?.clientId && config.github?.clientSecret && config.sessionSecret)
  const installUrl = config.github?.appSlug
    ? `${config.githubServerUrl}/apps/${config.github.appSlug}/installations/new`
    : undefined

  app.get('/healthz', c => c.json({
    configured: Boolean(githubApp),
    oauthEnabled,
    ok: true,
  }))

  app.get('/', (c) => {
    const session = config.sessionSecret
      ? unsealSession(getCookie(c, sessionCookieName), config.sessionSecret)
      : undefined

    return c.html(renderHomePage({
      configured: Boolean(githubApp),
      installUrl,
      loggedInUser: session?.login,
      oauthEnabled,
    }))
  })

  app.get('/setup', (c) => {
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

    return c.html(renderSetupPage({
      baseUrl,
      githubServerUrl: config.githubServerUrl,
      manifestJson: JSON.stringify(manifest),
    }))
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

    return c.html(renderSetupResultPage({
      appUrl: converted.html_url,
      envSnippet,
      slug: converted.slug,
    }))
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

  app.get('/dashboard', async (c) => {
    if (!oauthEnabled || !githubApp || !config.sessionSecret) {
      return c.redirect('/')
    }

    const session = unsealSession(getCookie(c, sessionCookieName), config.sessionSecret)
    if (!session) {
      return c.redirect('/auth/login')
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

      return c.html(renderDashboardPage({
        installations,
        installUrl,
        login: session.login,
        runs: runner ? runner.listRuns(allowedRepos) : [],
        serverUrl: config.githubServerUrl,
      }))
    }
    catch {
      deleteCookie(c, sessionCookieName, { path: '/' })
      return c.redirect('/auth/login')
    }
  })

  app.get('/runs/:id', (c) => {
    const run = runner?.getRun(c.req.param('id'))
    if (!run) {
      return c.text('Run not found.', 404)
    }

    return c.html(renderRunDetailPage(run, config.githubServerUrl))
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
