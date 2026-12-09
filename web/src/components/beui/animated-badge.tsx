import type { ReactNode } from 'react'

import { motion } from 'motion/react'

import { SPRING_SWAP } from '../../lib/ease'
import { cn } from '../../lib/utils'

export interface AnimatedBadgeProps {
  children: ReactNode
  className?: string
  pulse?: boolean
  tone?: 'amber' | 'emerald' | 'neutral' | 'red'
}

const toneClasses = {
  amber: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  emerald: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  neutral: 'border-border bg-muted/70 text-muted-foreground',
  red: 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300',
}

const dotClasses = {
  amber: 'bg-amber-500',
  emerald: 'bg-emerald-500',
  neutral: 'bg-zinc-400',
  red: 'bg-red-500',
}

export function AnimatedBadge({
  children,
  className,
  pulse = false,
  tone = 'neutral',
}: AnimatedBadgeProps) {
  return (
    <motion.span
      animate={{ opacity: 1, scale: 1 }}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium',
        toneClasses[tone],
        className,
      )}
      initial={{ opacity: 0, scale: 0.92 }}
      transition={SPRING_SWAP}
    >
      <span className="relative flex size-1.5">
        {pulse && (
          <span className={cn('absolute inline-flex size-full animate-ping rounded-full opacity-75', dotClasses[tone])} />
        )}
        <span className={cn('relative inline-flex size-1.5 rounded-full', dotClasses[tone])} />
      </span>
      {children}
    </motion.span>
  )
}
