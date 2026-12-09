import type { App } from 'octokit'

import type { AppConfig } from './config'
import type { Conclusion, Finding } from './findings'
import type { RunResult } from './output'
import type { ProviderStore } from './provider-store'

import { randomUUID } from 'node:crypto'

import { dirname, join, relative, resolve } from 'pathe'

import { filterToChangedLines, toChangedLines } from './changes'
import { writeProviderConfigFile } from './config'
import { formatSummary, formatTitle, formatUsage, toAnnotations, toConclusion, toFindings } from './findings'
import { completeCheckRun, createInProgressCheckRun, getInstallationToken, listPullRequestFiles, publishSummaryComment, splitRepository } from './github'
import { runAlint, warmupModelEndpoint } from './lint'
import { hasAlintConfig, preparePullRequestWorkspace } from './workspace'

export interface PullRequestJob {
  baseRef: string
  headSha: string
  installationId: number
  pullNumber: number
  repository: string
}

export interface RunRecord {
  conclusion?: Conclusion
  error?: string
  findings: Finding[]
  finishedAt?: string
  headSha: string
  id: string
  pullNumber: number
  repository: string
  startedAt: string
  status: 'completed' | 'failed' | 'in_progress' | 'superseded'
  title: string
  usage?: string
}

const maxHistoryEntries = 100

export class PullRequestRunner {
  private readonly activeRuns = new Map<string, AbortController>()
  private readonly history: RunRecord[] = []

  constructor(
    private readonly config: AppConfig,
    private readonly githubApp: App,
    private readonly providerStore: ProviderStore,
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
      findings: [],
      headSha: job.headSha,
      id: randomUUID(),
      pullNumber: job.pullNumber,
      repository: job.repository,
      startedAt: new Date().toISOString(),
      status: 'in_progress',
      title: 'Running',
    }

    this.recordRun(record)

    void this.execute(job, record, controller.signal)
      .catch((error) => {
        if (controller.signal.aborted) {
          return
        }
        console.error(`[alint-github-app] Run failed for ${key}@${job.headSha.slice(0, 7)}:`, error)
      })
      .finally(() => {
        if (this.activeRuns.get(key) === controller) {
          this.activeRuns.delete(key)
        }
      })

    return record.id
  }

  getRun(id: string): RunRecord | undefined {
    return this.history.find(entry => entry.id === id)
  }

  listRuns(repositories?: ReadonlySet<string>): RunRecord[] {
    if (!repositories) {
      return [...this.history]
    }
    return this.history.filter(entry => repositories.has(entry.repository))
  }

  private async execute(job: PullRequestJob, record: RunRecord, signal: AbortSignal): Promise<void> {
    const target = splitRepository(job.repository)
    const provider = await this.providerStore.resolveEffectiveProvider({
      fallback: this.config,
      ownerLogin: target.owner,
      repoFullName: job.repository,
    })

    if (!provider.enabled) {
      record.conclusion = 'neutral'
      record.finishedAt = new Date().toISOString()
      record.status = 'completed'
      record.title = 'Disabled for repository'
      return
    }

    const octokit = await this.githubApp.getInstallationOctokit(job.installationId)
    const detailsUrl = this.config.appBaseUrl ? `${this.config.appBaseUrl}/runs/${record.id}` : undefined

    const checkRunId = await createInProgressCheckRun(octokit, target, {
      detailsUrl,
      name: this.config.checkName,
      sha: job.headSha,
    })

    let cleanup: (() => Promise<void>) | undefined

    try {
      if (!provider.providerConfigToml) {
        record.conclusion = 'neutral'
        record.finishedAt = new Date().toISOString()
        record.status = 'completed'
        record.title = 'Skipped (no provider configured)'

        await completeCheckRun(octokit, target, checkRunId, {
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

      if (!hasAlintConfig(workspace.repoDir)) {
        record.conclusion = 'neutral'
        record.finishedAt = new Date().toISOString()
        record.status = 'completed'
        record.title = 'Skipped (no alint config)'

        await completeCheckRun(octokit, target, checkRunId, {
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

      if (signal.aborted) {
        return
      }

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
      record.finishedAt = new Date().toISOString()
      record.status = 'completed'
      record.title = title
      record.usage = usage

      await completeCheckRun(octokit, target, checkRunId, {
        annotations: toAnnotations(findings),
        conclusion,
        detailsUrl,
        summary,
        title,
      })

      await publishSummaryComment(octokit, target, job.pullNumber, summary, findings.length > 0)

      console.info(`[alint-github-app] Published ${title.toLowerCase()} to ${job.repository}#${job.pullNumber}@${job.headSha.slice(0, 7)}.`)
    }
    catch (error) {
      if (signal.aborted) {
        record.conclusion = 'neutral'
        record.finishedAt = new Date().toISOString()
        record.status = 'superseded'
        record.title = 'Superseded'

        await completeCheckRun(octokit, target, checkRunId, {
          annotations: [],
          conclusion: 'neutral',
          detailsUrl,
          summary: 'Superseded by a newer commit on this pull request.',
          title: 'Superseded',
        }).catch(() => {})
        return
      }

      const message = error instanceof Error ? error.message : String(error)
      record.conclusion = 'failure'
      record.error = message
      record.finishedAt = new Date().toISOString()
      record.status = 'failed'
      record.title = 'Run failed'

      await completeCheckRun(octokit, target, checkRunId, {
        annotations: [],
        conclusion: 'failure',
        detailsUrl,
        summary: `alint failed to complete this run:\n\n\`\`\`\n${message}\n\`\`\``,
        title: 'Run failed',
      }).catch(() => {})

      throw error
    }
    finally {
      await cleanup?.()
    }
  }

  private recordRun(record: RunRecord): void {
    this.history.unshift(record)
    if (this.history.length > maxHistoryEntries) {
      this.history.length = maxHistoryEntries
    }
  }
}
