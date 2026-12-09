import type { AppConfig } from './config'
import type { RepositoryContext } from './github-api'
import type { RunResult } from './output'

import { relative, resolve } from 'pathe'

import { filterToChangedLines, toChangedLines } from './changes'
import { formatSummary, formatTitle, formatUsage, toAnnotations, toConclusion, toFindings } from './findings'
import { completeCheckRun, createInProgressCheckRun, listPullRequestFiles, publishSummaryComment } from './github-api'
import { createInstallationToken } from './github-auth'
import { runAlint, warmupModelEndpoint } from './lint'
import { hasAlintConfig, preparePullRequestWorkspace } from './workspace'

export interface PullRequestJob {
  baseRef: string
  headSha: string
  installationId: number
  pullNumber: number
  repository: string
}

export class PullRequestRunner {
  private readonly activeRuns = new Map<string, AbortController>()

  constructor(private readonly config: AppConfig) {}

  enqueue(job: PullRequestJob): void {
    const key = `${job.repository}#${job.pullNumber}`
    const previous = this.activeRuns.get(key)
    if (previous) {
      previous.abort(new Error('Superseded by a newer pull request event.'))
    }

    const controller = new AbortController()
    this.activeRuns.set(key, controller)

    void this.execute(job, controller.signal)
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
  }

  private async execute(job: PullRequestJob, signal: AbortSignal): Promise<void> {
    const token = await createInstallationToken(
      this.config.githubApiUrl,
      this.config.appId,
      this.config.privateKey,
      job.installationId,
    )

    const repository: RepositoryContext = {
      apiUrl: this.config.githubApiUrl,
      repository: job.repository,
      token,
    }

    const checkRunId = await createInProgressCheckRun(repository, {
      name: this.config.checkName,
      sha: job.headSha,
    })

    let cleanup: (() => Promise<void>) | undefined

    try {
      const changedFiles = await listPullRequestFiles(repository, job.pullNumber)
      const changedLines = toChangedLines(changedFiles)

      const workspace = await preparePullRequestWorkspace({
        baseRef: job.baseRef,
        changedFiles,
        headSha: job.headSha,
        pullNumber: job.pullNumber,
        repository: job.repository,
        serverUrl: this.config.githubServerUrl,
        signal,
        token,
        workRoot: this.config.workRoot,
      })
      cleanup = workspace.cleanup

      if (!hasAlintConfig(workspace.repoDir)) {
        await completeCheckRun(repository, checkRunId, {
          annotations: [],
          conclusion: 'neutral',
          summary: `No \`alint.config.*\` found on base branch \`${job.baseRef}\`.`,
          title: 'Skipped (no alint config)',
        })
        return
      }

      let result: RunResult
      if (workspace.targets.length === 0) {
        result = { diagnostics: [], usage: { inputTokens: 0, outputTokens: 0 } }
      }
      else {
        await warmupModelEndpoint(this.config.providerEndpoint, this.config.apiKey, signal)
        result = await runAlint(this.config.alintCommand, workspace.targets, workspace.repoDir, signal)
        await workspace.saveCache()
      }

      if (signal.aborted) {
        return
      }

      const toRepositoryPath = (filePath: string) => relative(workspace.repoDir, resolve(workspace.repoDir, filePath))
      const diagnostics = filterToChangedLines(result.diagnostics, changedLines, toRepositoryPath)
      const findings = toFindings(diagnostics, toRepositoryPath)
      const title = formatTitle(findings)
      const summary = formatSummary(findings, {
        repository: job.repository,
        serverUrl: this.config.githubServerUrl,
        sha: job.headSha,
        usage: formatUsage(result),
      })

      await completeCheckRun(repository, checkRunId, {
        annotations: toAnnotations(findings),
        conclusion: toConclusion(findings),
        summary,
        title,
      })

      await publishSummaryComment(repository, job.pullNumber, summary, findings.length > 0)

      console.info(`[alint-github-app] Published ${title.toLowerCase()} to ${job.repository}#${job.pullNumber}@${job.headSha.slice(0, 7)}.`)
    }
    catch (error) {
      if (signal.aborted) {
        await completeCheckRun(repository, checkRunId, {
          annotations: [],
          conclusion: 'neutral',
          summary: 'Superseded by a newer commit on this pull request.',
          title: 'Superseded',
        }).catch(() => {})
        return
      }

      const message = error instanceof Error ? error.message : String(error)
      await completeCheckRun(repository, checkRunId, {
        annotations: [],
        conclusion: 'failure',
        summary: `alint failed to complete this run:\n\n\`\`\`\n${message}\n\`\`\``,
        title: 'Run failed',
      }).catch(() => {})

      throw error
    }
    finally {
      await cleanup?.()
    }
  }
}
