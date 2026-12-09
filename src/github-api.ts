import type { ChangedFile } from './changes'
import type { Annotation, Conclusion } from './findings'

import { array, number, object, optional, parse, string } from 'valibot'

import { summaryMarker } from './findings'

export interface CheckRunUpdate {
  annotations: readonly Annotation[]
  conclusion: Conclusion
  summary: string
  title: string
}

export interface RepositoryContext {
  apiUrl: string
  repository: string
  token: string
}

const annotationsPerRequest = 50
const itemsPerPage = 100

const checkRunSchema = object({ id: number() })
const commentsSchema = array(object({ body: optional(string()), id: number() }))
const filesSchema = array(object({ filename: string(), patch: optional(string()), status: string() }))

export async function completeCheckRun(
  repository: RepositoryContext,
  checkRunId: number,
  update: CheckRunUpdate,
): Promise<void> {
  const output = { summary: update.summary, title: update.title }

  await request(repository, 'PATCH', `/check-runs/${checkRunId}`, {
    conclusion: update.conclusion,
    output: { ...output, annotations: update.annotations.slice(0, annotationsPerRequest) },
    status: 'completed',
  })

  for (let offset = annotationsPerRequest; offset < update.annotations.length; offset += annotationsPerRequest) {
    await request(repository, 'PATCH', `/check-runs/${checkRunId}`, {
      output: { ...output, annotations: update.annotations.slice(offset, offset + annotationsPerRequest) },
    })
  }
}

export async function createInProgressCheckRun(
  repository: RepositoryContext,
  options: { name: string, sha: string },
): Promise<number> {
  const created = parse(checkRunSchema, await request(repository, 'POST', '/check-runs', {
    head_sha: options.sha,
    name: options.name,
    status: 'in_progress',
  }))

  return created.id
}

export async function listPullRequestFiles(repository: RepositoryContext, pullRequest: number): Promise<ChangedFile[]> {
  const files: ChangedFile[] = []

  for (let page = 1; ; page += 1) {
    const items = parse(
      filesSchema,
      await request(repository, 'GET', `/pulls/${pullRequest}/files?per_page=${itemsPerPage}&page=${page}`),
    )

    files.push(...items)

    if (items.length < itemsPerPage) {
      return files
    }
  }
}

export async function publishSummaryComment(
  repository: RepositoryContext,
  pullRequest: number,
  body: string,
  hasFindings: boolean,
): Promise<void> {
  const existing = await findSummaryComment(repository, pullRequest)

  if (existing !== undefined) {
    await request(repository, 'PATCH', `/issues/comments/${existing}`, { body })
    return
  }

  if (hasFindings) {
    await request(repository, 'POST', `/issues/${pullRequest}/comments`, { body })
  }
}

async function findSummaryComment(repository: RepositoryContext, pullRequest: number): Promise<number | undefined> {
  for (let page = 1; ; page += 1) {
    const comments = parse(
      commentsSchema,
      await request(repository, 'GET', `/issues/${pullRequest}/comments?per_page=${itemsPerPage}&page=${page}`),
    )
    const summary = comments.find(comment => comment.body?.includes(summaryMarker))

    if (summary !== undefined) {
      return summary.id
    }

    if (comments.length < itemsPerPage) {
      return undefined
    }
  }
}

async function request(repository: RepositoryContext, method: string, path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(`${repository.apiUrl}/repos/${repository.repository}${path}`, {
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      'Accept': 'application/vnd.github+json',
      'Authorization': `Bearer ${repository.token}`,
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    method,
  })

  if (!response.ok) {
    throw new Error(`GitHub ${method} ${path} failed with ${response.status}: ${await response.text()}`)
  }

  return response.json()
}
