import type { AppConfig } from './config'
import type { PullRequestJob } from './runner'

import { Hono } from 'hono'
import { number, object, optional, parse, string } from 'valibot'

import { verifyWebhookSignature } from './github-auth'

export interface EnqueueRunner {
  enqueue: (job: PullRequestJob) => void
}

const pullRequestWebhookSchema = object({
  action: string(),
  installation: optional(object({ id: number() })),
  pull_request: object({
    base: object({ ref: string() }),
    head: object({ sha: string() }),
    number: number(),
  }),
  repository: object({
    full_name: string(),
  }),
})

const handledActions = new Set(['opened', 'reopened', 'synchronize'])

export function createApp(config: Pick<AppConfig, 'webhookSecret'>, runner: EnqueueRunner): Hono {
  const app = new Hono()

  app.get('/healthz', c => c.json({ ok: true }))

  app.post('/webhooks/github', async (c) => {
    const rawBody = await c.req.text()
    const signature = c.req.header('x-hub-signature-256')

    if (!verifyWebhookSignature(rawBody, signature, config.webhookSecret)) {
      return c.json({ error: 'Invalid webhook signature' }, 401)
    }

    const event = c.req.header('x-github-event')
    if (event === 'ping') {
      return c.json({ ok: true, pong: true })
    }

    if (event !== 'pull_request') {
      return c.json({ ignored: true, reason: `Unhandled event: ${event ?? 'unknown'}` })
    }

    const payload = parse(pullRequestWebhookSchema, JSON.parse(rawBody))
    if (!handledActions.has(payload.action)) {
      return c.json({ ignored: true, reason: `Unhandled action: ${payload.action}` })
    }

    if (payload.installation === undefined) {
      return c.json({ error: 'Missing installation id in webhook payload' }, 400)
    }

    const job: PullRequestJob = {
      baseRef: payload.pull_request.base.ref,
      headSha: payload.pull_request.head.sha,
      installationId: payload.installation.id,
      pullNumber: payload.pull_request.number,
      repository: payload.repository.full_name,
    }

    runner.enqueue(job)

    return c.json({
      accepted: true,
      headSha: job.headSha,
      pullNumber: job.pullNumber,
      repository: job.repository,
    }, 202)
  })

  return app
}
