import { Icon } from '@iconify/react'

import { EmptyState, Page, RouterButtonLink } from '@/components/ui'

export function NotFoundPage() {
  return (
    <Page className="mx-auto max-w-xl pt-10">
      <EmptyState
        action={<RouterButtonLink size="sm" to="/" variant="secondary">Go home</RouterButtonLink>}
        description="The page you are looking for does not exist."
        icon={<Icon icon="mingcute:compass-line" />}
        title="Page not found"
      />
    </Page>
  )
}
