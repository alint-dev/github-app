import type { ReactNode } from 'react'

import type { AlertVariant } from '@/components/motion/alert'
import type { ButtonLinkProps } from '@/components/motion/button/base'
import type { InputProps } from '@/components/motion/input'

import { motion } from 'motion/react'
import { useHref, useLinkClickHandler } from 'react-router'

import { Alert, AlertContent, AlertDescription, AlertIcon, AlertTitle } from '@/components/motion/alert'
import { ButtonLink } from '@/components/motion/button/base'
import { CopyButton } from '@/components/motion/copy-button'
import { Input } from '@/components/motion/input'
import { EASE_OUT } from '@/lib/ease'
import { cn } from '@/lib/utils'

export function CodeBlock({ code, copyLabel = 'Copy', title }: { code: string, copyLabel?: string, title?: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-code text-code-foreground">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 py-1.5 pr-1.5 pl-3.5">
        <span className="truncate text-xs text-zinc-400">{title}</span>
        <CopyButton
          className="h-7 border-transparent text-xs text-zinc-400 hover:bg-white/10 hover:text-zinc-100"
          labels={{ copied: 'Copied', copy: copyLabel }}
          showLabel
          value={code}
        />
      </div>
      <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed [scrollbar-color:rgb(255_255_255/0.2)_transparent]">
        <code>{code}</code>
      </pre>
    </div>
  )
}

export function CopyField({ label, value }: { label: string, value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background py-1.5 pr-1.5 pl-3">
      <div className="min-w-0">
        <div className="text-xs text-muted-foreground">{label}</div>
        <code className="block truncate font-mono text-xs">{value}</code>
      </div>
      <CopyButton className="h-7 text-xs" showLabel value={value} />
    </div>
  )
}

export function EmptyState({ action, description, icon, title }: { action?: ReactNode, description?: ReactNode, icon: ReactNode, title: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border px-6 py-14 text-center">
      <div className="mb-1 grid size-10 place-items-center rounded-full bg-muted text-muted-foreground [&_svg]:size-5">{icon}</div>
      <div className="text-sm font-medium">{title}</div>
      {description && <p className="max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}

/**
 * Compact text field. beui's `Input` defaults to a 44px / 16px control, which
 * dwarfs the 13-14px UI around it; this keeps one control height app-wide.
 */
export function Field({ classNames, hint, ...props }: InputProps & { hint?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Input
        {...props}
        classNames={{
          ...classNames,
          field: cn('h-9 rounded-lg bg-background', classNames?.field),
          input: cn('text-sm', props.leftIcon ? 'pl-8' : 'pl-3', classNames?.input),
          label: cn('px-0 text-xs font-medium text-muted-foreground', classNames?.label),
          leftIcon: cn('left-2.5 [&_svg]:size-3.5', classNames?.leftIcon),
        }}
      />
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

/** beui `Alert` with the icon, title and description parts wired up. */
export function Notice({
  children,
  className,
  title,
  variant = 'default',
}: {
  children?: ReactNode
  className?: string
  title?: ReactNode
  variant?: AlertVariant
}) {
  return (
    <Alert className={className} variant={variant}>
      <AlertIcon />
      <AlertContent>
        {title && <AlertTitle>{title}</AlertTitle>}
        {children && <AlertDescription>{children}</AlertDescription>}
      </AlertContent>
    </Alert>
  )
}

/** Fade-in wrapper used by every routed page. */
export function Page({ children, className }: { children: ReactNode, className?: string }) {
  return (
    <motion.div
      animate={{ opacity: 1, y: 0 }}
      className={className}
      initial={{ opacity: 0, y: 6 }}
      transition={{ duration: 0.22, ease: EASE_OUT }}
    >
      {children}
    </motion.div>
  )
}

export function PageHeader({
  actions,
  description,
  eyebrow,
  title,
}: {
  actions?: ReactNode
  description?: ReactNode
  eyebrow?: ReactNode
  title: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0 space-y-1">
        {eyebrow && <div className="text-xs font-medium text-muted-foreground">{eyebrow}</div>}
        <h1 className="font-display text-xl font-semibold tracking-tight text-balance break-words">{title}</h1>
        {description && <p className="max-w-prose text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/** beui `ButtonLink` wired to React Router for in-app navigation. */
export function RouterButtonLink({ to, ...props }: Omit<ButtonLinkProps, 'href'> & { to: string }) {
  const href = useHref(to)
  const handleClick = useLinkClickHandler(to)
  return (
    <ButtonLink
      {...props}
      href={href}
      onClick={(event) => {
        props.onClick?.(event)
        if (!event.defaultPrevented)
          handleClick(event)
      }}
    />
  )
}

export function SectionHeading({ actions, children, description }: { actions?: ReactNode, children: ReactNode, description?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-4">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold">{children}</h2>
        {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
      </div>
      {actions}
    </div>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('animate-pulse rounded-md bg-muted', className)} />
}
