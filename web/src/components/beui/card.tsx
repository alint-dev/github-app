import type { HTMLMotionProps } from 'motion/react'
import type { ComponentPropsWithRef } from 'react'

import { motion, useReducedMotion } from 'motion/react'

import { SPRING_PRESS } from '../../lib/ease'
import { cn } from '../../lib/utils'

export interface CardProps extends Omit<HTMLMotionProps<'div'>, 'ref'> {
  interactive?: boolean
  variant?: 'default' | 'muted'
}

export function Card({
  children,
  className,
  interactive = false,
  variant = 'default',
  ...props
}: CardProps) {
  const reduce = Boolean(useReducedMotion())

  return (
    <motion.div
      className={cn(
        'relative flex flex-col rounded-2xl border text-card-foreground transition-[border-color,box-shadow,background-color] duration-200',
        variant === 'default'
          ? 'border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.03)]'
          : 'border-border bg-muted/50',
        interactive && 'cursor-pointer hover:border-border-strong',
        className,
      )}
      transition={SPRING_PRESS}
      whileTap={interactive && !reduce ? { scale: 0.985 } : undefined}
      {...props}
    >
      {children}
    </motion.div>
  )
}

export function CardContent({ className, ...props }: ComponentPropsWithRef<'div'>) {
  return (
    <div
      className={cn('px-5 py-4 text-sm', className)}
      {...props}
    />
  )
}

export function CardDescription({ className, ...props }: ComponentPropsWithRef<'p'>) {
  return (
    <p
      className={cn('mt-1 text-xs leading-relaxed text-muted-foreground', className)}
      {...props}
    />
  )
}

export function CardFooter({ className, ...props }: ComponentPropsWithRef<'div'>) {
  return (
    <div
      className={cn('flex items-center gap-2 border-t border-border px-5 py-3.5', className)}
      {...props}
    />
  )
}

export function CardHeader({ className, ...props }: ComponentPropsWithRef<'div'>) {
  return (
    <div
      className={cn('flex items-start justify-between gap-4 px-5 pt-5', className)}
      {...props}
    />
  )
}

export function CardTitle({ className, ...props }: ComponentPropsWithRef<'h3'>) {
  return (
    <h3
      className={cn('text-sm font-semibold tracking-tight text-foreground', className)}
      {...props}
    />
  )
}
