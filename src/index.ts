import process from 'node:process'

import { serve } from '@hono/node-server'

import { createGitHubAccess } from './access'
import { createApp, registerWebhookHandlers } from './app'
import { loadConfig, writeProviderConfig } from './config'
import { createDatabase } from './db'
import { createGitHubApp } from './github'
import { MemoryProviderStore, PostgresProviderStore } from './provider-store'
import { MemoryRunStore, PostgresRunStore } from './run-store'
import { PullRequestRunner } from './runner'

async function main(): Promise<void> {
  const config = loadConfig()
  const configPath = await writeProviderConfig(config)
  if (configPath) {
    console.info(`[alint-github-app] Default provider config written to ${configPath}`)
  }

  let providerStore
  let runStore
  if (config.databaseUrl) {
    const dbHandle = createDatabase(config.databaseUrl)
    await dbHandle.ensureSchema()
    providerStore = new PostgresProviderStore(dbHandle.db, config.encryptionKey)
    runStore = new PostgresRunStore(dbHandle.sql)
    console.info('[alint-github-app] Connected to PostgreSQL provider and run stores')
  }
  else {
    providerStore = new MemoryProviderStore(config.encryptionKey)
    runStore = new MemoryRunStore()
    console.warn('[alint-github-app] DATABASE_URL not set; providers and run history are kept in memory only.')
  }

  let githubApp
  let access
  if (config.github) {
    githubApp = createGitHubApp(config.github, config)
    access = createGitHubAccess(githubApp)
    registerWebhookHandlers(githubApp, new PullRequestRunner(config, githubApp, providerStore, runStore))
  }
  else {
    console.warn('[alint-github-app] Starting in setup mode. Visit /setup to create a GitHub App.')
  }

  const app = createApp(config, { access, githubApp, providerStore, runStore })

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
