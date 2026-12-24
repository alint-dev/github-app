import type { ReactNode } from 'react'

import type { Resource, StatusResponse } from './api'

import { createContext, use } from 'react'

import { useResource } from './api'

const StatusContext = createContext<null | Resource<StatusResponse>>(null)

export function StatusProvider({ children }: { children: ReactNode }) {
  const status = useResource<StatusResponse>('/api/status')
  return <StatusContext value={status}>{children}</StatusContext>
}

export function useStatus(): Resource<StatusResponse> {
  const value = use(StatusContext)
  if (!value)
    throw new Error('useStatus must be used inside <StatusProvider>')
  return value
}
