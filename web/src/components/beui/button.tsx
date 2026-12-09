import type { HTMLMotionProps } from 'motion/react'

import { motion, useReducedMotion } from 'motion/react'

import { SPRING_PRESS } from '../../lib/ease'
import { cn } from '../../lib/utils'

export interface MotionButtonProps extends Omit<HTMLMotionProps<'button'>, 'ref'> {
  size?: 'md' | 'sm'
  variant?: 'ghost' | 'primary' | 'secondary'
}

export function MotionButton({
  className,
  size = 'md',
  variant = 'secondary',
  ...props
}: MotionButtonProps) {
  const reduce = Boolean(useReducedMotion())

  return (
    <motion.button
      className={cn(
        'inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl font-medium transition-colors duration-150',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-50',
        size === 'sm' ? 'h-8 px-3 text-xs' : 'h-9 px-4 text-sm',
        variant === 'primary' && 'bg-primary text-primary-foreground shadow-sm hover:opacity-90',
        variant === 'secondary' && 'border border-border bg-card text-foreground hover:border-border-strong hover:bg-muted/50',
        variant === 'ghost' && 'text-muted-foreground hover:bg-muted/70 hover:text-foreground',
        className,
      )}
      transition={SPRING_PRESS}
      whileTap={reduce ? undefined : { scale: 0.96 }}
      {...props}
    />
  )
}
