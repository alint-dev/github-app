import { motion, useReducedMotion } from 'motion/react'

import { SPRING_TAB } from '../../lib/ease'
import { cn } from '../../lib/utils'

export interface PillTabItem<T extends string> {
  badge?: number
  id: T
  label: string
}

export interface PillTabsProps<T extends string> {
  className?: string
  items: readonly PillTabItem<T>[]
  layoutId?: string
  onChange: (id: T) => void
  value: T
}

export function PillTabs<T extends string>({
  className,
  items,
  layoutId = 'beui-pill-tab',
  onChange,
  value,
}: PillTabsProps<T>) {
  const reduce = Boolean(useReducedMotion())

  return (
    <div
      className={cn(
        'inline-flex items-center gap-1 rounded-full border border-border bg-muted/70 p-1',
        className,
      )}
      role="tablist"
    >
      {items.map((item) => {
        const active = item.id === value
        return (
          <button
            aria-selected={active}
            className={cn(
              'relative inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors',
              active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            )}
            key={item.id}
            onClick={() => onChange(item.id)}
            role="tab"
            type="button"
          >
            {active && (
              <motion.span
                className="absolute inset-0 rounded-full border border-border bg-card shadow-xs"
                layoutId={layoutId}
                transition={reduce ? { duration: 0 } : SPRING_TAB}
              />
            )}
            <span className="relative z-10">{item.label}</span>
            {item.badge !== undefined && (
              <span className="relative z-10 rounded-full bg-muted px-1.5 py-0.2 text-[10px] tabular-nums text-muted-foreground">
                {item.badge}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
