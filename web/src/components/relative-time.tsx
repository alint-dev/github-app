import { formatAbsolute, formatRelative } from '@/app/format'
import { Tooltip } from '@/components/motion/tooltip'

/** Relative timestamp with the exact date in a beui `Tooltip`. */
export function RelativeTime({ className, iso }: { className?: string, iso: string }) {
  return (
    <Tooltip content={formatAbsolute(iso)} side="top">
      <time className={className} dateTime={iso} tabIndex={0}>{formatRelative(iso)}</time>
    </Tooltip>
  )
}
