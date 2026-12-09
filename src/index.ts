import process from 'node:process'

import { serve } from '@hono/node-server'

import { createApp } from './app'
import { loadConfig, writeProviderConfig } from './config'
import { PullRequestRunner } from './runner'

async function main(): Promise<void> {
  const config = loadConfig()
  const configPath = await writeProviderConfig(config)
  console.info(`[alint-github-app] Provider config written to ${configPath}`)

  const runner = new PullRequestRunner(config)
  const app = createApp(config, runner)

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
