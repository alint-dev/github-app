import type { StatusIconStatus } from '@/components/motion/status-icon'

import type { Finding, RunSummary } from './api'

export interface RunState {
  /** Short human label for the run outcome. */
  label: string
  status: BadgeStatus
}

type BadgeStatus = StatusIconStatus

/**
 * Maps the raw `status` + `conclusion` pair to one user-facing label.
 * `status: failed` means the run itself crashed, while `conclusion: failure`
 * means alint ran and reported errors; they must not read the same.
 */
export function runState(run: Pick<RunSummary, 'conclusion' | 'skipReason' | 'status'>): RunState {
  switch (run.status) {
    case 'completed':
      if (run.skipReason)
        return { label: 'Skipped', status: 'idle' }
      break
    case 'failed':
      return { label: 'Errored', status: 'error' }
    case 'in_progress':
      return { label: 'Running', status: 'syncing' }
    case 'superseded':
      return { label: 'Superseded', status: 'idle' }
  }
  switch (run.conclusion) {
    case 'failure':
      return { label: 'Errors found', status: 'error' }
    case 'neutral':
      return { label: 'Warnings', status: 'warning' }
    case 'success':
      return { label: 'Passed', status: 'success' }
    default:
      return { label: 'Completed', status: 'idle' }
  }
}

const relativeFormat = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
const absoluteFormat = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' })

const RELATIVE_UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
]

export function countSeverities(findings: readonly Finding[]): { errors: number, warnings: number } {
  const errors = findings.filter(finding => finding.severity === 'error').length
  return { errors, warnings: findings.length - errors }
}

export function formatAbsolute(iso: string): string {
  return absoluteFormat.format(new Date(iso))
}

export function formatDuration(startIso: string, endIso: string): string {
  const total = Math.max(0, Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 1000))
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`
}

export function formatRelative(iso: string, now = Date.now()): string {
  const seconds = (new Date(iso).getTime() - now) / 1000
  for (const [unit, size] of RELATIVE_UNITS) {
    if (Math.abs(seconds) >= size) {
      return relativeFormat.format(Math.round(seconds / size), unit)
    }
  }
  return 'just now'
}

export function groupByPath(findings: readonly Finding[]): Array<[path: string, findings: Finding[]]> {
  const groups = new Map<string, Finding[]>()
  for (const finding of findings) {
    const list = groups.get(finding.path) ?? []
    list.push(finding)
    groups.set(finding.path, list)
  }
  for (const list of groups.values()) {
    list.sort((a, b) => a.line - b.line)
  }
  return [...groups]
}

export function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

const compactFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 1, notation: 'compact' })
const dayFormat = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short', timeZone: 'UTC' })

/** `YYYY-MM-DD` (UTC) → "Mar 4". */
export function formatDay(date: string): string {
  return dayFormat.format(new Date(`${date}T00:00:00Z`))
}

export function formatNumber(value: number): string {
  return value < 10_000 ? value.toLocaleString('en') : compactFormat.format(value)
}

export function formatPercent(rate: number | undefined): string {
  return rate === undefined ? '—' : `${Math.round(rate * 100)}%`
}

/** Share of linted runs with findings, or `undefined` when nothing was linted. */
export function problemRate(stats: { lintedRuns: number, problemRuns: number }): number | undefined {
  return stats.lintedRuns > 0 ? stats.problemRuns / stats.lintedRuns : undefined
}
