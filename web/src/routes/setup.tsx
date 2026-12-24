import type { ManifestResponse, SetupResultResponse } from '@/app/api'

import { Icon } from '@iconify/react'
import { useState } from 'react'
import { useSearchParams } from 'react-router'

import { useResource } from '@/app/api'
import { Button, ButtonLink } from '@/components/motion/button/base'
import { Card, CardContent, CardFooter } from '@/components/motion/card'
import { CodeBlock, CopyField, Field, Notice, Page, PageHeader, RouterButtonLink, Skeleton } from '@/components/ui'

const STEPS = ['Register the app', 'Save credentials', 'Install on repositories']

export function SetupDonePage() {
  const [params] = useSearchParams()
  const token = params.get('token')
  const result = useResource<SetupResultResponse>(token ? `/api/setup-result/${encodeURIComponent(token)}` : null)

  if (!token || result.error) {
    return (
      <Page className="mx-auto max-w-2xl space-y-6">
        <PageHeader
          description="Setup results are only kept for a short time. Start the registration again."
          title="This setup link has expired"
        />
        <RouterButtonLink to="/setup" variant="secondary">
          <Icon className="size-4" icon="mingcute:arrow-left-line" />
          Back to setup
        </RouterButtonLink>
      </Page>
    )
  }

  return (
    <Page className="mx-auto max-w-2xl space-y-6">
      <Steps current={1} />
      <PageHeader
        description="Add these variables to the server's .env file, then restart the server. This page expires shortly."
        title={result.data ? `Created ${result.data.slug}` : 'Creating the app…'}
      />

      {result.data
        ? (
            <>
              <CodeBlock code={result.data.envSnippet} copyLabel="Copy .env" title=".env" />
              <Notice title="Next: install the app" variant="info">
                After restarting, install the app on the repositories alint should check.
              </Notice>
              <div className="flex justify-end">
                <ButtonLink href={`${result.data.appUrl}/installations/new`} rel="noreferrer" target="_blank">
                  Install on repositories
                  <Icon className="size-4" icon="mingcute:arrow-right-up-line" />
                </ButtonLink>
              </div>
            </>
          )
        : <Skeleton className="h-56 w-full rounded-xl" />}
    </Page>
  )
}

export function SetupPage() {
  const manifest = useResource<ManifestResponse>('/api/manifest')
  const [org, setOrg] = useState('alint-dev')
  const baseUrl = manifest.data?.baseUrl ?? window.location.origin
  const owner = org.trim()

  return (
    <Page className="mx-auto max-w-2xl space-y-6">
      <Steps current={0} />
      <PageHeader
        description="GitHub creates the app from a manifest with the webhook, OAuth callback and permissions already filled in."
        title="Register the GitHub App"
      />

      <Card variant="muted">
        <CardContent className="space-y-5">
          <Field
            hint="Leave empty to register the app under your personal account."
            label="Organization"
            leftIcon={<Icon icon="mingcute:github-fill" />}
            onChange={setOrg}
            placeholder="my-org"
            value={org}
          />
          <div className="space-y-2">
            <div className="text-xs font-medium text-muted-foreground">Prefilled URLs</div>
            <CopyField label="Webhook URL" value={`${baseUrl}/webhooks/github`} />
            <CopyField label="OAuth callback" value={`${baseUrl}/auth/callback`} />
          </div>
          {manifest.error && <Notice title="Could not load the app manifest" variant="destructive">{manifest.error.message}</Notice>}
        </CardContent>
        <CardFooter className="justify-end border-t border-border pt-6">
          {manifest.data
            ? (
                <form
                  action={owner
                    ? `${manifest.data.githubServerUrl}/organizations/${encodeURIComponent(owner)}/settings/apps/new`
                    : manifest.data.actionUrl}
                  method="post"
                >
                  <input name="manifest" type="hidden" value={JSON.stringify(manifest.data.manifest)} />
                  <Button type="submit">
                    <Icon className="size-4" icon="mingcute:github-fill" />
                    {owner ? `Create app in ${owner}` : 'Create app on my account'}
                    <Icon className="size-4" icon="mingcute:arrow-right-up-line" />
                  </Button>
                </form>
              )
            : <Skeleton className="h-10 w-48 rounded-full" />}
        </CardFooter>
      </Card>
    </Page>
  )
}

function Steps({ current }: { current: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
      {STEPS.map((step, index) => (
        <li className="flex items-center gap-2" key={step}>
          <span
            className={
              index < current
                ? 'grid size-5 place-items-center rounded-full bg-success/15 text-success'
                : index === current
                  ? 'grid size-5 place-items-center rounded-full bg-foreground font-medium text-background'
                  : 'grid size-5 place-items-center rounded-full border border-border text-muted-foreground'
            }
          >
            {index < current ? <Icon className="size-3" icon="mingcute:check-line" /> : index + 1}
          </span>
          <span className={index === current ? 'font-medium text-foreground' : 'text-muted-foreground'}>{step}</span>
          {index < STEPS.length - 1 && <span aria-hidden className="h-px w-6 bg-border" />}
        </li>
      ))}
    </ol>
  )
}
