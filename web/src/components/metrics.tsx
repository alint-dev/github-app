import type { ReactNode } from 'react'

import type { DailyBucket, RuleCount, ScopeStats } from '@/app/api'

import { Icon } from '@iconify/react'

import { formatDay, formatNumber, formatPercent, pluralize, problemRate } from '@/app/format'
import { Card } from '@/components/motion/card'
import { Collapsible, CollapsibleContent, CollapsibleIndicator, CollapsibleTrigger } from '@/components/motion/collapsible'
import { Tabs, TabsList, TabsTrigger } from '@/components/motion/tabs'
import { Tooltip } from '@/components/motion/tooltip'
import { Skeleton } from '@/components/ui'
import { cn } from '@/lib/utils'

export const PERIODS = [7, 30, 90] as const

interface Segment {
  color: string
  value: number
}

export function PeriodPicker({ days, onChange }: { days: number, onChange: (days: number) => void }) {
  return (
    <Tabs onValueChange={value => onChange(Number(value))} value={String(days)} variant="segment">
      <TabsList aria-label="Time range">
        {PERIODS.map(period => (
          <TabsTrigger className="px-3 text-xs" key={period} value={String(period)}>
            {period}
            d
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}

/** Headline numbers for a scope. Problem rate leads: it is the question the page answers. */
export function StatTiles({ stats }: { stats: ScopeStats }) {
  const rate = problemRate(stats)
  const skipped = stats.runs - stats.lintedRuns - stats.failedRuns
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-border bg-border lg:grid-cols-4">
      <Tile
        hint={stats.lintedRuns > 0 ? `${stats.problemRuns} of ${pluralize(stats.lintedRuns, 'linted run')} had findings` : 'No linted runs yet'}
        label="Problem rate"
        value={formatPercent(rate)}
      />
      <Tile
        hint={[
          stats.failedRuns > 0 && `${stats.failedRuns} errored`,
          skipped > 0 && `${skipped} skipped`,
        ].filter(Boolean).join(' · ') || 'None errored or skipped'}
        label="Linted runs"
        value={formatNumber(stats.lintedRuns)}
      />
      <Tile
        hint={`${formatNumber(stats.inputTokens)} in · ${formatNumber(stats.outputTokens)} out`}
        label="Tokens"
        value={formatNumber(stats.inputTokens + stats.outputTokens)}
      />
      <Tile
        hint={stats.topRules.length > 0 ? `across ${pluralize(stats.topRules.length, 'rule')}` : 'No findings reported'}
        label="Findings"
        value={formatNumber(stats.findings)}
      />
    </dl>
  )
}

export function StatTilesSkeleton() {
  return <Skeleton className="h-[98px] w-full rounded-xl" />
}

function ChartCard({ children, legend, table, title }: { children: ReactNode, legend?: ReactNode, table: ReactNode, title: string }) {
  return (
    <Card className="gap-4 px-5 py-4" variant="muted">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h3 className="text-sm font-semibold">{title}</h3>
        {legend}
      </div>
      {children}
      <Collapsible>
        <CollapsibleTrigger className="flex cursor-pointer items-center gap-1 text-xs text-muted-foreground transition-colors hover:text-foreground">
          Show as table
          <CollapsibleIndicator className="size-3.5" />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="mt-3 max-h-64 overflow-auto rounded-lg border border-border bg-background">{table}</div>
        </CollapsibleContent>
      </Collapsible>
    </Card>
  )
}

/**
 * Daily bar chart on one y-axis. Segments stack from the baseline with a 2px
 * surface gap; only the data end (top) is rounded.
 */
function DailyBars({
  daily,
  format = formatNumber,
  segments,
  tooltip,
}: {
  daily: DailyBucket[]
  format?: (value: number) => string
  segments: (day: DailyBucket) => Segment[]
  tooltip: (day: DailyBucket) => ReactNode
}) {
  const totals = daily.map(day => segments(day).reduce((sum, s) => sum + s.value, 0))
  const max = niceMax(Math.max(0, ...totals))

  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
      <div className="flex h-36 flex-col justify-between text-right text-[11px] text-muted-foreground tabular-nums">
        <span className="-translate-y-1/2">{format(max)}</span>
        <span className="-translate-y-1/2">{format(max / 2)}</span>
        <span className="translate-y-1/2">0</span>
      </div>
      <div className="relative h-36">
        <div aria-hidden className="pointer-events-none absolute inset-0 flex flex-col justify-between">
          <div className="border-t border-dashed border-border" />
          <div className="border-t border-dashed border-border" />
          <div className="border-t border-border" />
        </div>
        <div className="absolute inset-0 flex items-stretch gap-[2px]">
          {daily.map(day => (
            <Tooltip content={tooltip(day)} key={day.date} side="top">
              <div className="group flex min-w-0 flex-1 flex-col-reverse gap-[2px] rounded-t-[4px] hover:bg-foreground/[0.04]">
                {segments(day).filter(s => s.value > 0).map((segment, index, visible) => (
                  <div
                    className={cn('min-h-[2px] w-full', index === visible.length - 1 && 'rounded-t-[4px]')}
                    key={segment.color}
                    style={{ backgroundColor: segment.color, height: `${(segment.value / max) * 100}%` }}
                  />
                ))}
              </div>
            </Tooltip>
          ))}
        </div>
      </div>
      <div />
      <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground">
        <span>{daily[0] && formatDay(daily[0].date)}</span>
        <span>{daily.at(-1) && formatDay(daily.at(-1)!.date)}</span>
      </div>
    </div>
  )
}

function DailyTable({ columns, daily }: { columns: Array<[label: string, value: (day: DailyBucket) => number | string]>, daily: DailyBucket[] }) {
  return (
    <table className="w-full text-left text-xs tabular-nums">
      <thead className="sticky top-0 bg-background text-muted-foreground">
        <tr>
          <th className="px-3 py-2 font-medium">Day (UTC)</th>
          {columns.map(([label]) => <th className="px-3 py-2 text-right font-medium" key={label}>{label}</th>)}
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {[...daily].reverse().map(day => (
          <tr key={day.date}>
            <td className="px-3 py-1.5">{day.date}</td>
            {columns.map(([label, value]) => <td className="px-3 py-1.5 text-right" key={label}>{value(day)}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function LegendItem({ color, label }: { color: string, label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span aria-hidden className="size-2.5 rounded-[3px]" style={{ backgroundColor: color }} />
      {label}
    </span>
  )
}

/** Rounds up to 1, 2 or 5 × 10ⁿ so gridline labels stay readable. */
function niceMax(value: number): number {
  if (value <= 4)
    return Math.max(1, value)
  const magnitude = 10 ** Math.floor(Math.log10(value))
  return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(step => step * magnitude >= value) ?? 10) * magnitude
}

function Tile({ hint, label, value }: { hint: ReactNode, label: string, value: ReactNode }) {
  return (
    <div className="min-w-0 bg-muted px-4 py-3.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-display text-2xl font-semibold tracking-tight tabular-nums">{value}</dd>
      <dd className="mt-0.5 truncate text-xs text-muted-foreground">{hint}</dd>
    </div>
  )
}

function TooltipRows({ date, rows }: { date: string, rows: Array<[color: null | string, label: string, value: string]> }) {
  return (
    <div className="min-w-36 space-y-1 text-xs">
      <div className="font-medium">{formatDay(date)}</div>
      {rows.map(([color, label, value]) => (
        <div className="flex items-center gap-2" key={label}>
          {color && <span aria-hidden className="size-2 rounded-[2px]" style={{ backgroundColor: color }} />}
          <span className="text-muted-foreground">{label}</span>
          <span className="ml-auto pl-3 tabular-nums">{value}</span>
        </div>
      ))}
    </div>
  )
}

const CLEAN = 'var(--series-1)'
const PROBLEM = 'var(--series-2)'

export function RunsChart({ daily }: { daily: DailyBucket[] }) {
  return (
    <ChartCard
      legend={(
        <div className="flex items-center gap-3">
          <LegendItem color={CLEAN} label="Clean" />
          <LegendItem color={PROBLEM} label="With findings" />
        </div>
      )}
      table={(
        <DailyTable
          columns={[
            ['Linted', day => day.lintedRuns],
            ['With findings', day => day.problemRuns],
            ['Problem rate', day => formatPercent(problemRate(day))],
          ]}
          daily={daily}
        />
      )}
      title="Linted runs per day"
    >
      <DailyBars
        daily={daily}
        segments={day => [
          { color: CLEAN, value: day.lintedRuns - day.problemRuns },
          { color: PROBLEM, value: day.problemRuns },
        ]}
        tooltip={day => (
          <TooltipRows
            date={day.date}
            rows={[
              [CLEAN, 'Clean', String(day.lintedRuns - day.problemRuns)],
              [PROBLEM, 'With findings', String(day.problemRuns)],
              [null, 'Problem rate', formatPercent(problemRate(day))],
            ]}
          />
        )}
      />
    </ChartCard>
  )
}

/** Stat tiles, both daily charts and top rules for an owner or repository. */
export function ScopeMetrics({ showRepositories, stats }: { showRepositories: boolean, stats: ScopeStats | undefined }) {
  if (!stats) {
    return (
      <div className="space-y-4">
        <StatTilesSkeleton />
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-60 rounded-2xl" />
          <Skeleton className="h-60 rounded-2xl" />
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-4">
      <StatTiles stats={stats} />
      <div className="grid gap-4 lg:grid-cols-2">
        <RunsChart daily={stats.daily} />
        <TokensChart daily={stats.daily} />
      </div>
      <TopRules rules={stats.topRules} showRepositories={showRepositories} />
    </div>
  )
}

export function TokensChart({ daily }: { daily: DailyBucket[] }) {
  return (
    <ChartCard
      table={(
        <DailyTable
          columns={[
            ['Input', day => day.inputTokens.toLocaleString('en')],
            ['Output', day => day.outputTokens.toLocaleString('en')],
          ]}
          daily={daily}
        />
      )}
      title="Tokens per day"
    >
      <DailyBars
        daily={daily}
        segments={day => [{ color: CLEAN, value: day.inputTokens + day.outputTokens }]}
        tooltip={day => (
          <TooltipRows
            date={day.date}
            rows={[
              [null, 'Input', day.inputTokens.toLocaleString('en')],
              [null, 'Output', day.outputTokens.toLocaleString('en')],
            ]}
          />
        )}
      />
    </ChartCard>
  )
}

export function TopRules({ rules, showRepositories }: { rules: RuleCount[], showRepositories: boolean }) {
  const max = Math.max(1, ...rules.map(rule => rule.count))
  return (
    <Card className="gap-3 px-5 py-4" variant="muted">
      <h3 className="text-sm font-semibold">Top rules</h3>
      {rules.length === 0
        ? (
            <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Icon className="size-4" icon="mingcute:check-circle-line" />
              No findings in this period.
            </p>
          )
        : (
            <ol className="space-y-2.5">
              {rules.map(rule => (
                <li className="space-y-1" key={rule.ruleId}>
                  <div className="flex flex-col gap-0.5 text-xs sm:flex-row sm:items-baseline sm:gap-3">
                    <code className="min-w-0 truncate font-mono" title={rule.ruleId}>{rule.ruleId}</code>
                    <span className="shrink-0 text-muted-foreground tabular-nums sm:ml-auto">
                      {[
                        rule.errors > 0 && pluralize(rule.errors, 'error'),
                        rule.warnings > 0 && pluralize(rule.warnings, 'warning'),
                        showRepositories && pluralize(rule.repositories, 'repo'),
                      ].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-foreground/[0.06]">
                    <div className="h-full rounded-full bg-series-1" style={{ width: `${(rule.count / max) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ol>
          )}
    </Card>
  )
}
