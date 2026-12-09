import process from 'node:process'

import { serve } from '@hono/node-server'

import { createApp, registerWebhookHandlers } from './app'
import { loadConfig, writeProviderConfig } from './config'
import { createGitHubApp } from './github'
import { PullRequestRunner } from './runner'

async function main(): Promise<void> {
  const config = loadConfig()
  const configPath = await writeProviderConfig(config)
  if (configPath) {
    console.info(`[alint-github-app] Provider config written to ${configPath}`)
  }

  let githubApp
  let runner
  if (config.github) {
    githubApp = createGitHubApp(config.github, config)
    runner = new PullRequestRunner(config, githubApp)
    registerWebhookHandlers(githubApp, runner)
  }
  else {
    console.warn('[alint-github-app] Starting in setup mode. Visit /setup to create a GitHub App.')
  }

  const app = createApp(config, { githubApp, runner })

  serve({
    fetch: app.fetch,
    hostname: config.host,
    port: config.port,
  }, (info) => {
    console.info(`[alint-github-app] Listening on http://${info.address}:${info.port}`)
  })
}

void main().catch((error) => {
  console.error('[alint-github-app] Fatal startup error:', error)
  process.exit(1)
})
