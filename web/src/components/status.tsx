import type { RunSummary } from '@/app/api'
import type { StatusIconStatus } from '@/components/motion/status-icon'

import { runState } from '@/app/format'
import { StatusIcon } from '@/components/motion/status-icon'
import { TextShimmer } from '@/components/motion/text-shimmer'
import { cn } from '@/lib/utils'

const TEXT_TONE: Record<StatusIconStatus, string> = {
  error: 'text-rose-600 dark:text-rose-400',
  idle: 'text-muted-foreground',
  success: 'text-emerald-600 dark:text-emerald-400',
  syncing: 'text-foreground',
  warning: 'text-amber-600 dark:text-amber-400',
}

export function RunStatus({ run, size }: { run: Pick<RunSummary, 'conclusion' | 'skipReason' | 'status'>, size?: 'md' | 'sm' }) {
  const state = runState(run)
  return <StatusLabel label={state.label} size={size} status={state.status} />
}

/**
 * beui `StatusIcon` with a plain text label beside it, used in place of
 * bordered badge chips. The icon morphs when the status changes.
 */
export function StatusLabel({
  className,
  label,
  size = 'sm',
  status,
  tone = true,
}: {
  className?: string
  label: string
  size?: 'md' | 'sm'
  status: StatusIconStatus
  /** Colour the label in the status colour. Off keeps it muted. */
  tone?: boolean
}) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 font-medium whitespace-nowrap',
        size === 'sm' ? 'text-xs' : 'text-sm',
        tone ? TEXT_TONE[status] : 'text-muted-foreground',
        className,
      )}
    >
      <StatusIcon decorative size={size === 'sm' ? 14 : 18} status={status} />
      {status === 'syncing' ? <TextShimmer duration={1.6}>{label}</TextShimmer> : label}
    </span>
  )
}
