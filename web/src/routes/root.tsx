import { Icon } from '@iconify/react'
import { useRef } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router'

import { useMe } from '@/app/me'
import { ownerPath } from '@/app/paths'
import { useStatus } from '@/app/status'
import { Toaster } from '@/components/motion/animated-toast-stack'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/motion/dropdown-menu'
import { ThemeToggle } from '@/components/motion/theme-toggle'
import { Tooltip } from '@/components/motion/tooltip'

export function RootLayout() {
  const { data: status } = useStatus()
  const user = status?.user ?? null

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border bg-background/80 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-6 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-1.5">
            <Link className="flex shrink-0 items-center gap-2 rounded-md" to={user ? '/dashboard' : '/'}>
              <img alt="" className="size-6" src="/alint-logo.svg" />
              <span className="text-sm font-semibold tracking-tight">alint</span>
            </Link>
            {user && <OwnerSwitcher />}
          </div>

          <div className="ml-auto flex items-center gap-1">
            <Tooltip content="Toggle theme" side="bottom">
              <ThemeToggle
                className="size-8 rounded-full text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                iconClassName="size-4"
                variant="circle"
              />
            </Tooltip>
            {user && <UserMenu githubServerUrl={status?.githubServerUrl ?? 'https://github.com'} login={user.login} />}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        <Outlet />
      </main>
      <Toaster position="bottom-right" />
    </div>
  )
}

/** Current owner from the URL, with a menu to jump to any other installation. */
function OwnerSwitcher() {
  const { data: me } = useMe()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [, host, login] = pathname.split('/')
  const current = host === 'github' ? me?.owners.find(o => o.login.toLowerCase() === login?.toLowerCase()) : undefined

  if (!me || me.owners.length === 0)
    return null

  return (
    <>
      <span aria-hidden className="text-lg font-light text-border-strong select-none">/</span>
      <DropdownMenu>
        <DropdownMenuTrigger>
          <button
            aria-label="Switch owner"
            className="group flex h-8 min-w-0 items-center gap-2 rounded-lg px-2 text-sm font-medium outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
            type="button"
          >
            {current
              ? (
                  <>
                    <img alt="" className="size-5 rounded-md bg-muted" src={current.avatarUrl || `${me.serverUrl}/${current.login}.png?size=40`} />
                    <span className="truncate">{current.login}</span>
                  </>
                )
              : <span className="text-muted-foreground">Select owner</span>}
            <Icon className="size-3.5 shrink-0 text-muted-foreground" icon="mingcute:selector-vertical-line" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          <DropdownMenuLabel>Installations</DropdownMenuLabel>
          {me.owners.map(owner => (
            <DropdownMenuItem key={owner.login} onSelect={() => navigate(ownerPath('github', owner.login))}>
              <img alt="" className="size-4 rounded bg-muted" src={owner.avatarUrl || `${me.serverUrl}/${owner.login}.png?size=32`} />
              <span className="min-w-0 flex-1 truncate">{owner.login}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{owner.repositoryCount}</span>
              {owner.login === current?.login && <Icon className="size-3.5" icon="mingcute:check-line" />}
            </DropdownMenuItem>
          ))}
          {me.installUrl && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => window.open(me.installUrl!, '_blank', 'noopener,noreferrer')}>
                <Icon icon="mingcute:add-line" />
                Add an installation
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

function UserMenu({ githubServerUrl, login }: { githubServerUrl: string, login: string }) {
  const logoutForm = useRef<HTMLFormElement>(null)

  return (
    <>
      <span aria-hidden className="mx-1.5 h-5 w-px bg-border" />
      <DropdownMenu>
        <DropdownMenuTrigger>
          <button
            aria-label={`Account menu for ${login}`}
            className="group flex h-8 items-center gap-2 rounded-full pr-2 pl-1 text-sm font-medium outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
            type="button"
          >
            <img alt="" className="size-6 rounded-full bg-muted" src={`${githubServerUrl}/${login}.png?size=48`} />
            <span className="hidden sm:inline">{login}</span>
            <Icon className="size-3.5 text-muted-foreground transition-transform duration-200 group-data-[state=open]:rotate-180" icon="mingcute:down-line" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuLabel>
            Signed in as
            {' '}
            <span className="font-medium text-foreground">{login}</span>
          </DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => window.open(`${githubServerUrl}/${login}`, '_blank', 'noopener,noreferrer')}>
            <Icon icon="mingcute:github-line" />
            GitHub profile
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => logoutForm.current?.requestSubmit()} tone="destructive">
            <Icon icon="mingcute:exit-line" />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <form action="/auth/logout" hidden method="post" ref={logoutForm} />
    </>
  )
}
