import type { Octokit } from 'octokit'

import type { ChangedFile } from './changes'
import type { AppConfig, GitHubAppCredentials } from './config'
import type { Annotation, Conclusion } from './findings'

import { App, Octokit as OctokitClient } from 'octokit'

import { summaryMarker } from './findings'

export interface CheckRunUpdate {
  annotations: readonly Annotation[]
  conclusion: Conclusion
  detailsUrl?: string
  summary: string
  title: string
}

export interface RepoTarget {
  owner: string
  repo: string
}

const annotationsPerRequest = 50

export async function completeCheckRun(
  octokit: Octokit,
  target: RepoTarget,
  checkRunId: number,
  update: CheckRunUpdate,
  signal?: AbortSignal,
): Promise<void> {
  const output = { summary: update.summary, title: update.title }

  signal?.throwIfAborted()
  await octokit.rest.checks.update({
    check_run_id: checkRunId,
    conclusion: update.conclusion,
    details_url: update.detailsUrl,
    output: { ...output, annotations: update.annotations.slice(0, annotationsPerRequest) },
    owner: target.owner,
    repo: target.repo,
    status: 'completed',
  })

  for (let offset = annotationsPerRequest; offset < update.annotations.length; offset += annotationsPerRequest) {
    if (signal?.aborted)
      return
    await octokit.rest.checks.update({
      check_run_id: checkRunId,
      output: { ...output, annotations: update.annotations.slice(offset, offset + annotationsPerRequest) },
      owner: target.owner,
      repo: target.repo,
    })
  }
}

export function createGitHubApp(credentials: GitHubAppCredentials, config: Pick<AppConfig, 'githubApiUrl'>): App {
  const CustomOctokit = config.githubApiUrl === 'https://api.github.com'
    ? OctokitClient
    : OctokitClient.defaults({ baseUrl: config.githubApiUrl })

  const oauth = credentials.clientId && credentials.clientSecret
    ? {
        clientId: credentials.clientId,
        clientSecret: credentials.clientSecret,
      }
    : undefined

  return new App({
    appId: credentials.appId,
    Octokit: CustomOctokit,
    privateKey: credentials.privateKey,
    webhooks: {
      secret: credentials.webhookSecret,
    },
    ...(oauth ? { oauth } : {}),
  })
}

export async function createInProgressCheckRun(
  octokit: Octokit,
  target: RepoTarget,
  options: { detailsUrl?: string, name: string, sha: string },
): Promise<number> {
  const { data } = await octokit.rest.checks.create({
    details_url: options.detailsUrl,
    head_sha: options.sha,
    name: options.name,
    owner: target.owner,
    repo: target.repo,
    status: 'in_progress',
  })

  return Number(data.id)
}

export async function getInstallationToken(octokit: Octokit): Promise<string> {
  const auth = await octokit.auth({ type: 'installation' }) as { token: string }
  return auth.token
}

export async function listPullRequestFiles(octokit: Octokit, target: RepoTarget, pullNumber: number): Promise<ChangedFile[]> {
  const files = await octokit.paginate(octokit.rest.pulls.listFiles, {
    owner: target.owner,
    per_page: 100,
    pull_number: pullNumber,
    repo: target.repo,
  })

  return files.map(file => ({
    filename: file.filename,
    patch: file.patch,
    status: file.status,
  }))
}

export async function publishSummaryComment(
  octokit: Octokit,
  target: RepoTarget,
  pullNumber: number,
  body: string,
  hasFindings: boolean,
  signal: AbortSignal,
): Promise<void> {
  const comments = await octokit.paginate(octokit.rest.issues.listComments, {
    issue_number: pullNumber,
    owner: target.owner,
    per_page: 100,
    repo: target.repo,
  })

  const existing = comments.find(comment => comment.body?.includes(summaryMarker))

  if (signal.aborted)
    return

  if (existing !== undefined) {
    await octokit.rest.issues.updateComment({
      body,
      comment_id: existing.id,
      owner: target.owner,
      repo: target.repo,
    })
    return
  }

  if (hasFindings) {
    await octokit.rest.issues.createComment({
      body,
      issue_number: pullNumber,
      owner: target.owner,
      repo: target.repo,
    })
  }
}

export function splitRepository(fullName: string): RepoTarget {
  const [owner, repo] = fullName.split('/')
  if (!owner || !repo) {
    throw new Error(`Invalid repository full name: ${fullName}`)
  }
  return { owner, repo }
}
