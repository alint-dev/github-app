import type { ReactNode } from 'react'

import type { MeResponse, Resource } from './api'

import { createContext, use, useEffect } from 'react'

import { useResource } from './api'
import { useStatus } from './status'

const MeContext = createContext<Resource<MeResponse> | undefined>(undefined)

/** Loads the signed-in user's owners once, for the header and every scoped page. */
export function MeProvider({ children }: { children: ReactNode }) {
  const { data: status } = useStatus()
  const me = useResource<MeResponse>(status?.user ? '/api/me' : null)
  return <MeContext value={me}>{children}</MeContext>
}

/** Sends the browser to GitHub sign-in when an API call reports a missing or expired session. */
export function useLoginRedirect(error: undefined | { status: number }): boolean {
  const unauthorized = error?.status === 401
  useEffect(() => {
    if (unauthorized)
      window.location.assign('/auth/login')
  }, [unauthorized])
  return unauthorized
}

export function useMe(): Resource<MeResponse> {
  const me = use(MeContext)
  if (!me)
    throw new Error('useMe must be used inside <MeProvider>')
  return me
}
