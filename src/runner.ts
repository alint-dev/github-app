import type { App } from 'octokit'

import type { AppConfig } from './config'
import type { CheckRunUpdate } from './github'
import type { RunResult } from './output'
import type { ProviderStore } from './provider-store'
import type { RunRecord, RunStore } from './run-store'

import { randomUUID } from 'node:crypto'

import { dirname, join, relative, resolve } from 'pathe'

import { filterToChangedLines, toChangedLines } from './changes'
import { writeProviderConfigFile } from './config'
import { formatSummary, formatTitle, formatUsage, toAnnotations, toConclusion, toFindings } from './findings'
import { completeCheckRun, createInProgressCheckRun, getInstallationToken, listPullRequestFiles, publishSummaryComment, splitRepository } from './github'
import { runAlint, warmupModelEndpoint } from './lint'
import { countSeverities } from './run-store'
import { hasAlintConfig, preparePullRequestWorkspace } from './workspace'

export type { RunRecord } from './run-store'

export interface PullRequestJob {
  baseRef: string
  headRef?: string
  headSha: string
  installationId: number
  pullAuthor?: string
  pullNumber: number
  pullTitle?: string
  repository: string
}

export class PullRequestRunner {
  private readonly activeRuns = new Map<string, AbortController>()

  private readonly publications = new Map<string, Promise<void>>()

  constructor(
    private readonly config: AppConfig,
    private readonly githubApp: App,
    private readonly providerStore: ProviderStore,
    private readonly runStore: RunStore,
  ) {}

  enqueue(job: PullRequestJob): string {
    const key = `${job.repository}#${job.pullNumber}`
    const previous = this.activeRuns.get(key)
    if (previous) {
      previous.abort(new Error('Superseded by a newer pull request event.'))
    }

    const controller = new AbortController()
    this.activeRuns.set(key, controller)

    const record: RunRecord = {
      errorCount: 0,
      findings: [],
      headSha: job.headSha,
      host: 'github',
      id: randomUUID(),
      ownerLogin: splitRepository(job.repository).owner,
      pull: {
        author: job.pullAuthor,
        baseRef: job.baseRef,
        headRef: job.headRef,
        number: job.pullNumber,
        title: job.pullTitle,
      },
      repository: job.repository,
      startedAt: new Date().toISOString(),
      status: 'in_progress',
      title: 'Running',
      warningCount: 0,
    }

    void this.save(record)
      .then(() => this.execute(key, job, record, controller.signal))
      .catch((error) => {
        if (controller.signal.aborted) {
          return
        }
        console.error(`[alint-github-app] Run failed for ${key}@${job.headSha.slice(0, 7)}:`, error)
      })
      .finally(async () => {
        await this.save(record)
        if (this.activeRuns.get(key) === controller) {
          this.activeRuns.delete(key)
        }
      })

    return record.id
  }

  private async execute(key: string, job: PullRequestJob, record: RunRecord, signal: AbortSignal): Promise<void> {
    const target = splitRepository(job.repository)
    const detailsUrl = this.config.appBaseUrl ? `${this.config.appBaseUrl}${runPath(record)}` : undefined
    let closeCheck: ((update: CheckRunUpdate) => Promise<void>) | undefined
    let cleanup: (() => Promise<void>) | undefined

    try {
      signal.throwIfAborted()

      const provider = await this.providerStore.resolveEffectiveProvider({
        fallback: this.config,
        host: record.host,
        ownerLogin: target.owner,
        repoFullName: job.repository,
      })

      signal.throwIfAborted()

      if (!provider.enabled) {
        record.conclusion = 'neutral'
        record.finishedAt = new Date().toISOString()
        record.status = 'completed'
        record.title = 'Disabled for repository'
        record.skipReason = 'disabled'
        return
      }

      const octokit = await this.githubApp.getInstallationOctokit(job.installationId)
      signal.throwIfAborted()

      const checkRunId = await createInProgressCheckRun(octokit, target, {
        detailsUrl,
        name: this.config.checkName,
        sha: job.headSha,
      })
      // A cancelled run still needs to close its own in-progress check.
      closeCheck = update => this.publish(key, () => completeCheckRun(octokit, target, checkRunId, update))
      signal.throwIfAborted()

      const finish = (update: CheckRunUpdate, comment = false) => this.publish(key, async () => {
        await completeCheckRun(octokit, target, checkRunId, update, signal)
        closeCheck = undefined

        if (comment && !signal.aborted) {
          try {
            await publishSummaryComment(octokit, target, job.pullNumber, update.summary, record.findings.length > 0, signal)
          }
          catch (commentError) {
            console.error(`[alint-github-app] Failed to publish summary comment for ${key}@${job.headSha.slice(0, 7)}:`, commentError)
          }
        }
      })

      if (!provider.providerConfigToml) {
        record.conclusion = 'neutral'
        record.finishedAt = new Date().toISOString()
        record.status = 'completed'
        record.title = 'Skipped (no provider configured)'
        record.skipReason = 'no-provider'

        await finish({
          annotations: [],
          conclusion: 'neutral',
          detailsUrl,
          summary: 'No alint model provider is configured for this repository or owner.',
          title: record.title,
        })
        return
      }

      const [changedFiles, cloneToken] = await Promise.all([
        listPullRequestFiles(octokit, target, job.pullNumber),
        getInstallationToken(octokit),
      ])
      signal.throwIfAborted()
      const changedLines = toChangedLines(changedFiles)

      const workspace = await preparePullRequestWorkspace({
        baseRef: job.baseRef,
        changedFiles,
        headSha: job.headSha,
        pullNumber: job.pullNumber,
        repository: job.repository,
        serverUrl: this.config.githubServerUrl,
        signal,
        token: cloneToken,
        workRoot: this.config.workRoot,
      })
      cleanup = workspace.cleanup
      signal.throwIfAborted()

      if (!hasAlintConfig(workspace.repoDir)) {
        record.conclusion = 'neutral'
        record.finishedAt = new Date().toISOString()
        record.status = 'completed'
        record.title = 'Skipped (no alint config)'
        record.skipReason = 'no-config'

        await finish({
          annotations: [],
          conclusion: 'neutral',
          detailsUrl,
          summary: `No \`alint.config.*\` found on base branch \`${job.baseRef}\`.`,
          title: record.title,
        })
        return
      }

      let result: RunResult
      if (workspace.targets.length === 0) {
        result = { diagnostics: [], usage: { inputTokens: 0, outputTokens: 0 } }
      }
      else {
        const xdgConfigHome = join(dirname(workspace.repoDir), 'xdg-config')
        await writeProviderConfigFile(provider.providerConfigToml, xdgConfigHome)

        if (provider.endpoint && provider.apiKey) {
          await warmupModelEndpoint(provider.endpoint, provider.apiKey, signal)
        }
        result = await runAlint(this.config.alintCommand, workspace.targets, workspace.repoDir, {
          signal,
          xdgConfigHome,
        })
        await workspace.saveCache()
      }

      signal.throwIfAborted()

      const toRepositoryPath = (filePath: string) => relative(workspace.repoDir, resolve(workspace.repoDir, filePath))
      const diagnostics = filterToChangedLines(result.diagnostics, changedLines, toRepositoryPath)
      const findings = toFindings(diagnostics, toRepositoryPath)
      const conclusion = toConclusion(findings)
      const title = formatTitle(findings)
      const usage = formatUsage(result)
      const summary = formatSummary(findings, {
        repository: job.repository,
        serverUrl: this.config.githubServerUrl,
        sha: job.headSha,
        usage,
      })

      record.conclusion = conclusion
      record.findings = findings
      Object.assign(record, countSeverities(findings))
      record.finishedAt = new Date().toISOString()
      record.status = 'completed'
      record.title = title
      record.usage = {
        cachedRules: result.execution?.cached,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        ruleRuns: result.execution?.completed,
      }
      await this.save(record)

      await finish({
        annotations: toAnnotations(findings),
        conclusion,
        detailsUrl,
        summary,
        title,
      }, true)

      console.info(`[alint-github-app] Published ${title.toLowerCase()} to ${job.repository}#${job.pullNumber}@${job.headSha.slice(0, 7)}.`)
    }
    catch (error) {
      if (signal.aborted) {
        record.conclusion = 'neutral'
        record.finishedAt = new Date().toISOString()
        record.status = 'superseded'
        record.title = 'Superseded'

        if (closeCheck) {
          await closeCheck({
            annotations: [],
            conclusion: 'neutral',
            detailsUrl,
            summary: 'Superseded by a newer commit on this pull request.',
            title: 'Superseded',
          }).catch(() => {})
        }
        return
      }

      const message = error instanceof Error ? error.message : String(error)
      record.conclusion = 'failure'
      record.error = message
      record.finishedAt = new Date().toISOString()
      record.status = 'failed'
      record.title = 'Run failed'

      if (closeCheck) {
        await closeCheck({
          annotations: [],
          conclusion: 'failure',
          detailsUrl,
          summary: `alint failed to complete this run:\n\n\`\`\`\n${message}\n\`\`\``,
          title: 'Run failed',
        }).catch(() => {})
      }

      throw error
    }
    finally {
      await cleanup?.()
    }
  }

  private async publish(key: string, action: () => Promise<void>): Promise<void> {
    const previous = this.publications.get(key) ?? Promise.resolve()
    const current = previous.then(action)
    // Propagate errors to the caller without rejecting the next run's wait.
    const tail = current.catch(() => {})
    this.publications.set(key, tail)
    try {
      await current
    }
    finally {
      if (this.publications.get(key) === tail)
        this.publications.delete(key)
    }
  }

  private async save(record: RunRecord): Promise<void> {
    try {
      await this.runStore.save(record)
    }
    catch (error) {
      console.error(`[alint-github-app] Failed to persist run ${record.id}:`, error)
    }
  }
}

/** Canonical web path of a run; also the Check Run `details_url`. */
export function runPath(run: Pick<RunRecord, 'host' | 'id' | 'repository'>): string {
  return `/${run.host}/${run.repository}/-/runs/${run.id}`
}
