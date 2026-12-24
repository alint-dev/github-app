import { Icon } from '@iconify/react'
import { Navigate } from 'react-router'

import { useStatus } from '@/app/status'
import { ButtonLink } from '@/components/motion/button/base'
import { Page, RouterButtonLink, Skeleton } from '@/components/ui'

const FEATURES = [
  {
    description: 'Findings land as a Check Run with inline annotations, plus one summary comment that updates in place.',
    icon: 'mingcute:git-pull-request-line',
    title: 'Every pull request',
  },
  {
    description: 'Fork PRs run against the base branch config. Only changed JS and TS sources are overlaid.',
    icon: 'mingcute:shield-line',
    title: 'Safe for forks',
  },
  {
    description: 'Use any OpenAI-compatible endpoint, per account or per repository. GitHub Actions can fetch it over OIDC.',
    icon: 'mingcute:ai-line',
    title: 'Your own model',
  },
]

export function HomePage() {
  const { data: status, loading } = useStatus()

  if (status?.user)
    return <Navigate replace to="/dashboard" />

  return (
    <Page className="mx-auto flex max-w-3xl flex-col items-center pt-10 text-center sm:pt-16">
      <img alt="" className="size-14" src="/alint-logo.svg" />
      <h1 className="mt-6 font-display text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
        alint on every pull request
      </h1>
      <p className="mt-3 max-w-xl text-base text-balance text-muted-foreground">
        A GitHub App that runs alint on pull requests and reports findings as Check Runs and a summary comment.
      </p>

      <div className="mt-8 flex min-h-12 flex-wrap items-center justify-center gap-3">
        {loading
          ? <Skeleton className="h-12 w-56 rounded-full" />
          : status?.oauthEnabled
            ? (
                <>
                  <ButtonLink href="/auth/login" size="lg">
                    <Icon className="size-4.5" icon="mingcute:github-fill" />
                    Sign in with GitHub
                  </ButtonLink>
                  {status.installUrl && (
                    <ButtonLink href={status.installUrl} rel="noreferrer" size="lg" target="_blank" variant="secondary">
                      Install the app
                      <Icon className="size-4" icon="mingcute:arrow-right-up-line" />
                    </ButtonLink>
                  )}
                </>
              )
            : (
                <RouterButtonLink size="lg" to="/setup">
                  <Icon className="size-4.5" icon="mingcute:github-fill" />
                  Register the GitHub App
                </RouterButtonLink>
              )}
      </div>
      {!loading && !status?.oauthEnabled && (
        <p className="mt-3 text-xs text-muted-foreground">
          This server has no GitHub App credentials yet.
        </p>
      )}

      <ul className="mt-16 grid w-full gap-px overflow-hidden rounded-2xl border border-border bg-border text-left sm:grid-cols-3">
        {FEATURES.map(feature => (
          <li className="bg-card p-5" key={feature.title}>
            <Icon className="size-5 text-muted-foreground" icon={feature.icon} />
            <h2 className="mt-3 text-sm font-medium">{feature.title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{feature.description}</p>
          </li>
        ))}
      </ul>
    </Page>
  )
}
