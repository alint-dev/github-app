import type { HTMLMotionProps } from 'motion/react'

import { Copy } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'

import { EASE_OUT, SPRING_PRESS, SPRING_SWAP } from '../../lib/ease'
import { cn } from '../../lib/utils'

export interface CopyButtonProps extends Omit<HTMLMotionProps<'button'>, 'children' | 'ref' | 'value'> {
  label?: string
  showLabel?: boolean
  timeout?: number
  value: string
}

const ICON_VARIANTS = {
  center: { filter: 'blur(0px)', opacity: 1, scale: 1 },
  enter: (reduce: boolean) => ({
    filter: reduce ? 'blur(0px)' : 'blur(4px)',
    opacity: 0,
    scale: reduce ? 1 : 0.5,
  }),
  exit: (reduce: boolean) => ({
    filter: reduce ? 'blur(0px)' : 'blur(4px)',
    opacity: 0,
    scale: reduce ? 1 : 0.5,
    transition: { duration: 0.12, ease: EASE_OUT },
  }),
}

export function CopyButton({
  className,
  label = 'Copy',
  onClick,
  showLabel = false,
  timeout = 1600,
  value,
  ...rest
}: CopyButtonProps) {
  const reduce = Boolean(useReducedMotion())
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  return (
    <motion.button
      aria-label={showLabel ? undefined : label}
      className={cn(
        'inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors duration-200',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        copied
          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
          : 'border-border bg-card text-muted-foreground hover:border-border-strong hover:text-foreground',
        className,
      )}
      onClick={async (event) => {
        onClick?.(event)
        if (event.defaultPrevented) {
          return
        }
        try {
          await navigator.clipboard.writeText(value)
        }
        catch {
          return
        }
        setCopied(true)
        clearTimeout(timer.current)
        timer.current = setTimeout(setCopied, timeout, false)
      }}
      transition={SPRING_PRESS}
      type="button"
      whileTap={reduce ? undefined : { scale: 0.95 }}
      {...rest}
    >
      <span aria-hidden="true" className="relative inline-flex size-3.5 shrink-0 items-center justify-center">
        <AnimatePresence custom={reduce} initial={false}>
          <motion.span
            animate="center"
            className="absolute inset-0 inline-flex items-center justify-center"
            custom={reduce}
            exit="exit"
            initial="enter"
            key={copied ? 'check' : 'copy'}
            transition={{ ...SPRING_SWAP, opacity: { duration: 0.12, ease: EASE_OUT } }}
            variants={ICON_VARIANTS}
          >
            {copied
              ? (
                  <svg className="size-3.5" fill="none" viewBox="0 0 16 16">
                    <motion.path
                      animate={{ pathLength: 1 }}
                      d="M3.2 8.4L6.4 11.6L12.8 4.8"
                      initial={{ pathLength: reduce ? 1 : 0 }}
                      stroke="currentColor"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="1.9"
                      transition={{ delay: 0.05, duration: 0.26, ease: EASE_OUT }}
                    />
                  </svg>
                )
              : <Copy className="size-3.5" />}
          </motion.span>
        </AnimatePresence>
      </span>
      {showLabel && <span>{copied ? 'Copied' : label}</span>}
    </motion.button>
  )
}
