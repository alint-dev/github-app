import type { ButtonState } from '@/components/motion/button/stateful'

import { useCallback, useEffect, useRef, useState } from 'react'

import { toast } from '@/components/motion/animated-toast-stack'

const SETTLE_MS = 1800

/**
 * Drives a beui `StatefulButton` through loading → success / error, and
 * reports the outcome with a beui toast.
 */
export function useSave(successMessage: string) {
  const [state, setState] = useState<ButtonState>('idle')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timer.current), [])

  const settle = (next: ButtonState) => {
    setState(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(setState, SETTLE_MS, 'idle')
  }

  const run = useCallback(async (action: () => Promise<void>) => {
    clearTimeout(timer.current)
    setState('loading')
    try {
      await action()
      settle('success')
      toast.success(successMessage)
    }
    catch (error: unknown) {
      settle('error')
      toast.error('Could not save changes', { description: error instanceof Error ? error.message : String(error) })
    }
  }, [successMessage])

  return { run, state }
}
