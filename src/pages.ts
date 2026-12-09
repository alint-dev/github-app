import type { RunRecord } from './runner'

export interface InstallationSummary {
  accountLogin: string
  htmlUrl: string
  id: number
  repositories: string[]
}

export function renderDashboardPage(options: {
  installations: readonly InstallationSummary[]
  installUrl?: string
  login: string
  runs: readonly RunRecord[]
  serverUrl: string
}): string {
  const installationCards = options.installations.length === 0
    ? '<p class="muted">No installations found for this GitHub account yet.</p>'
    : options.installations.map(item => `
        <div class="card">
          <div class="row">
            <strong>${escapeHtml(item.accountLogin)}</strong>
            <a href="${escapeHtml(item.htmlUrl)}">Configure on GitHub</a>
          </div>
          <p class="muted">${item.repositories.length === 0 ? 'All or selected repositories' : item.repositories.map(r => `<code>${escapeHtml(r)}</code>`).join(', ')}</p>
        </div>
      `).join('')

  const runRows = options.runs.length === 0
    ? '<tr><td colspan="5" class="muted">No runs recorded since server start.</td></tr>'
    : options.runs.map(run => `
        <tr>
          <td><a href="/runs/${escapeHtml(run.id)}">${escapeHtml(run.repository)}#${run.pullNumber}</a></td>
          <td><code>${escapeHtml(run.headSha.slice(0, 7))}</code></td>
          <td>${escapeHtml(run.status)}${run.conclusion ? ` (${escapeHtml(run.conclusion)})` : ''}</td>
          <td>${escapeHtml(run.title)}</td>
          <td><a href="${escapeHtml(`${options.serverUrl}/${run.repository}/pull/${run.pullNumber}`)}">PR</a></td>
        </tr>
      `).join('')

  return layout('Dashboard · alint', `
    <div class="row">
      <h1>Dashboard</h1>
      <form method="post" action="/auth/logout">
        <span class="muted">@${escapeHtml(options.login)}</span>
        <button class="btn" type="submit">Sign out</button>
      </form>
    </div>
    <section>
      <div class="row">
        <h2>Installations</h2>
        ${options.installUrl ? `<a class="btn primary" href="${escapeHtml(options.installUrl)}">Install / Add Repositories</a>` : ''}
      </div>
      ${installationCards}
    </section>
    <section>
      <h2>Recent Runs</h2>
      <table>
        <thead>
          <tr><th>Pull Request</th><th>Commit</th><th>Status</th><th>Result</th><th>Link</th></tr>
        </thead>
        <tbody>${runRows}</tbody>
      </table>
    </section>
  `)
}

export function renderHomePage(options: {
  configured: boolean
  installUrl?: string
  loggedInUser?: string
  oauthEnabled: boolean
}): string {
  const actions: string[] = []

  if (!options.configured) {
    actions.push('<a class="btn primary" href="/setup">Create GitHub App (Manifest Setup)</a>')
  }
  else {
    if (options.oauthEnabled) {
      actions.push(
        options.loggedInUser
          ? `<a class="btn primary" href="/dashboard">Open Dashboard (@${escapeHtml(options.loggedInUser)})</a>`
          : '<a class="btn primary" href="/auth/login">Sign in with GitHub</a>',
      )
    }
    if (options.installUrl) {
      actions.push(`<a class="btn" href="${escapeHtml(options.installUrl)}">Install on GitHub</a>`)
    }
  }

  return layout('alint GitHub App', `
    <h1>alint GitHub App</h1>
    <p class="muted">Automated alint checks for pull requests, including external fork pull requests.</p>
    <div class="card">
      <p><strong>Status:</strong> ${options.configured ? 'Configured and listening for webhooks' : 'Setup required'}</p>
      <div class="actions">${actions.join(' ')}</div>
    </div>
  `)
}

export function renderRunDetailPage(run: RunRecord, serverUrl: string): string {
  const rows = run.findings.length === 0
    ? '<tr><td colspan="4" class="muted">No findings.</td></tr>'
    : run.findings.map(finding => `
        <tr>
          <td>${escapeHtml(finding.severity)}</td>
          <td><a href="${escapeHtml(`${serverUrl}/${run.repository}/blob/${run.headSha}/${encodeURI(finding.path)}#L${finding.line}`)}"><code>${escapeHtml(`${finding.path}:${finding.line}`)}</code></a></td>
          <td><code>${escapeHtml(finding.ruleId)}</code></td>
          <td>${escapeHtml(finding.message)}${finding.suggestion ? `<br><span class="muted">${escapeHtml(finding.suggestion)}</span>` : ''}</td>
        </tr>
      `).join('')

  return layout(`Run ${run.repository}#${run.pullNumber} · alint`, `
    <h1>${escapeHtml(run.repository)}#${run.pullNumber}</h1>
    <p class="muted">
      Commit <code>${escapeHtml(run.headSha.slice(0, 7))}</code> ·
      Status: <strong>${escapeHtml(run.status)}</strong>${run.conclusion ? ` (${escapeHtml(run.conclusion)})` : ''} ·
      <a href="${escapeHtml(`${serverUrl}/${run.repository}/pull/${run.pullNumber}`)}">View PR on GitHub</a>
    </p>
    ${run.usage ? `<p class="muted">${escapeHtml(run.usage)}</p>` : ''}
    ${run.error ? `<pre><code>${escapeHtml(run.error)}</code></pre>` : ''}
    <table>
      <thead>
        <tr><th>Severity</th><th>Location</th><th>Rule</th><th>Finding</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `)
}

export function renderSetupPage(options: {
  baseUrl: string
  githubServerUrl: string
  manifestJson: string
}): string {
  return layout('Setup alint GitHub App', `
    <h1>Create alint GitHub App</h1>
    <p class="muted">Register a GitHub App with the required permissions, webhook URL, and OAuth callback in one step.</p>
    <div class="card">
      <p><strong>Base URL:</strong> <code>${escapeHtml(options.baseUrl)}</code></p>
      <p><strong>Webhook URL:</strong> <code>${escapeHtml(`${options.baseUrl}/webhooks/github`)}</code></p>
      <p><strong>OAuth Callback:</strong> <code>${escapeHtml(`${options.baseUrl}/auth/callback`)}</code></p>
      <form method="post" action="${escapeHtml(`${options.githubServerUrl}/settings/apps/new`)}">
        <input type="hidden" name="manifest" value="${escapeHtml(options.manifestJson)}">
        <button class="btn primary" type="submit">Create GitHub App on GitHub</button>
      </form>
    </div>
  `)
}

export function renderSetupResultPage(options: {
  appUrl: string
  envSnippet: string
  slug: string
}): string {
  return layout('GitHub App Created', `
    <h1>GitHub App Created</h1>
    <p class="muted">Save these environment variables and restart the server.</p>
    <div class="card">
      <p><strong>App:</strong> <a href="${escapeHtml(options.appUrl)}">${escapeHtml(options.slug)}</a></p>
      <pre><code>${escapeHtml(options.envSnippet)}</code></pre>
      <div class="actions">
        <a class="btn primary" href="${escapeHtml(`${options.appUrl}/installations/new`)}">Install on Repositories</a>
        <a class="btn" href="/">Back to Home</a>
      </div>
    </div>
  `)
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\'', '&#39;')
}

function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    :root { color-scheme: light dark; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; }
    body { max-width: 960px; margin: 2rem auto; padding: 0 1rem; line-height: 1.5; }
    .muted { opacity: 0.72; }
    .card { border: 1px solid color-mix(in srgb, currentColor 18%, transparent); border-radius: 10px; padding: 1rem 1.25rem; margin: 1rem 0; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
    .actions { display: flex; gap: 0.75rem; margin-top: 1rem; flex-wrap: wrap; }
    .btn { display: inline-block; padding: 0.5rem 0.9rem; border-radius: 8px; border: 1px solid color-mix(in srgb, currentColor 25%, transparent); text-decoration: none; color: inherit; background: transparent; cursor: pointer; font: inherit; }
    .btn.primary { background: #1f883d; border-color: #1f883d; color: #fff; }
    table { width: 100%; border-collapse: collapse; margin-top: 0.75rem; }
    th, td { text-align: left; padding: 0.55rem 0.65rem; border-bottom: 1px solid color-mix(in srgb, currentColor 14%, transparent); vertical-align: top; }
    pre { overflow-x: auto; padding: 0.85rem; border-radius: 8px; background: color-mix(in srgb, currentColor 8%, transparent); }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
  </style>
</head>
<body>${body}</body>
</html>`
}
