import process from 'node:process'

import { serve } from '@hono/node-server'

import { createApp, registerWebhookHandlers } from './app'
import { loadConfig, writeProviderConfig } from './config'
import { createDatabase } from './db'
import { createGitHubApp } from './github'
import { MemoryProviderStore, PostgresProviderStore } from './provider-store'
import { PullRequestRunner } from './runner'

async function main(): Promise<void> {
  const config = loadConfig()
  const configPath = await writeProviderConfig(config)
  if (configPath) {
    console.info(`[alint-github-app] Default provider config written to ${configPath}`)
  }

  let providerStore
  if (config.databaseUrl) {
    const dbHandle = createDatabase(config.databaseUrl)
    await dbHandle.ensureSchema()
    providerStore = new PostgresProviderStore(dbHandle.db, config.encryptionKey)
    console.info('[alint-github-app] Connected to PostgreSQL provider store')
  }
  else {
    providerStore = new MemoryProviderStore(config.encryptionKey)
    console.warn('[alint-github-app] DATABASE_URL not set; using in-memory provider store.')
  }

  let githubApp
  let runner
  if (config.github) {
    githubApp = createGitHubApp(config.github, config)
    runner = new PullRequestRunner(config, githubApp, providerStore)
    registerWebhookHandlers(githubApp, runner)
  }
  else {
    console.warn('[alint-github-app] Starting in setup mode. Visit /setup to create a GitHub App.')
  }

  const app = createApp(config, { githubApp, providerStore, runner })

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
