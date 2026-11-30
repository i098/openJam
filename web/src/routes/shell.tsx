import { useMutation, useQuery } from '@tanstack/react-query'
import {
  createRoute,
  Link,
  Outlet,
  redirect,
  useNavigate,
  useParams,
  useRouterState,
} from '@tanstack/react-router'
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { SearchPalette } from '@/components/search-palette'
import { Button } from '@/components/ui/button'
import { Icon, type IconName } from '@/components/ui/icon'
import { Input } from '@/components/ui/input'
import { Popover } from '@/components/ui/popover'
import { api, errorText, type Me, type ProjectSummary, queryClient, session } from '@/lib/api'
import { cn } from '@/lib/cn'
import { setTheme, type Theme, useTheme } from '@/lib/theme'
import { rootRoute } from '@/router'
import { ThreadList } from '@/routes/chat'
import { Inbox } from '@/routes/notifications'
import { SettingsModal, validateSettingsSearch } from '@/routes/settings'

/** Loads the session, or sends the visitor to the sign-in page. */
export async function requireSession(): Promise<Me> {
  try {
    return await queryClient.fetchQuery({ queryKey: ['me'], queryFn: session, staleTime: 30_000 })
  } catch {
    throw redirect({ to: '/login' })
  }
}

export const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: async () => {
    const me = await requireSession()
    throw me.project
      ? redirect({ to: '/p/$projectId/pulse', params: { projectId: me.project.id } })
      : redirect({ to: '/start' })
  },
})

export const shellRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'shell',
  validateSearch: validateSettingsSearch,
  loader: requireSession,
  component: Shell,
})

const COLLAPSE_KEY = 'sidebar'

const navLink =
  'flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-primary-soft aria-[current=page]:bg-primary-soft aria-[current=page]:font-medium aria-[current=page]:text-foreground'

const THEMES: { id: Theme; label: string; icon: IconName }[] = [
  { id: 'light', label: 'Light', icon: 'sun' },
  { id: 'dark', label: 'Dark', icon: 'moon' },
  { id: 'system', label: 'System', icon: 'system' },
]

function Shell() {
  const me = shellRoute.useLoaderData()
  const { projectId } = useParams({ strict: false })
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const navigate = useNavigate()
  const settings = shellRoute.useSearch({
    select: (s) => (s.settings ? (s.page ?? 'account') : null),
  })
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === '1')
  const [drawer, setDrawer] = useState(false)
  const projects = useQuery({
    queryKey: ['projects'],
    queryFn: () => api<{ projects: ProjectSummary[] }>('/v1/projects'),
  })

  // The drawer is a phone-only control: close it after every navigation.
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the trigger
  useEffect(() => setDrawer(false), [pathname])

  function toggleCollapsed() {
    localStorage.setItem(COLLAPSE_KEY, collapsed ? '0' : '1')
    setCollapsed(!collapsed)
  }

  async function signOut() {
    await api('/auth/logout', { method: 'POST' }).catch(() => null)
    queryClient.clear()
    await navigate({ to: '/login' })
  }

  const projectName = projects.data?.projects.find((p) => p.id === projectId)?.name
  const crumbs = [
    ...(projectName ? [projectName] : []),
    pathname === '/start'
      ? 'Set up a project'
      : pathname.endsWith('/pulse')
        ? 'Pulse'
        : pathname.endsWith('/chat')
          ? 'Chat'
          : pathname.includes('/prompts/')
            ? 'Prompt'
            : pathname.includes('/content/')
              ? 'Editor'
              : pathname.endsWith('/delivery')
                ? 'Delivery'
                : pathname.endsWith('/plan')
                  ? 'Content plan'
                  : 'Analytics',
  ]
  // Labels hide on a collapsed desktop sidebar. On a phone the drawer is always full width.
  const label = collapsed ? 'md:hidden' : ''

  return (
    <div className="flex min-h-dvh">
      {drawer && (
        <button
          type="button"
          aria-label="Close navigation"
          className="fixed inset-0 z-20 bg-foreground/40 md:hidden"
          onClick={() => setDrawer(false)}
        />
      )}
      <aside
        aria-label="Navigation"
        className={cn(
          'fixed inset-y-0 left-0 z-30 flex w-64 flex-col border-r border-border bg-sidebar text-sidebar-foreground transition-transform md:sticky md:top-0 md:h-dvh md:translate-x-0 md:transition-[width]',
          drawer ? 'translate-x-0' : '-translate-x-full',
          collapsed && 'md:w-[52px]',
        )}
      >
        <div className="flex h-10 items-center gap-2 px-3.5">
          <Link to="/" className={cn('font-semibold text-foreground', label)}>
            openJam
          </Link>
        </div>
        <div className={cn('flex gap-1 px-2.5 pb-2', label)}>
          <select
            aria-label="Project"
            className="h-8 w-full truncate rounded-md border border-border bg-card pl-2 pr-6 text-sm text-foreground"
            value={projectId ?? ''}
            onChange={(e) =>
              e.target.value === '+'
                ? navigate({ to: '/start' })
                : navigate({ to: '/p/$projectId', params: { projectId: e.target.value } })
            }
          >
            {!projectId && <option value="">Choose a project</option>}
            {projects.data?.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="+">New project…</option>
          </select>
          {projectId && projectName && (
            <JarActions key={projectId} projectId={projectId} name={projectName} />
          )}
        </div>
        <nav aria-label="Project" className="flex flex-col gap-0.5 px-2 pt-1">
          {projectId ? (
            <>
              <Link
                to="/p/$projectId/pulse"
                params={{ projectId }}
                className={navLink}
                title="Pulse"
              >
                <Icon name="pulse" />
                <span className={label}>Pulse</span>
              </Link>
              <Link
                to="/p/$projectId"
                params={{ projectId }}
                activeOptions={{ exact: true }}
                className={navLink}
                title="Analytics"
              >
                <Icon name="dashboard" />
                <span className={label}>Analytics</span>
              </Link>
              <Link
                to="/p/$projectId/plan"
                params={{ projectId }}
                className={navLink}
                title="Content plan"
              >
                <Icon name="prompts" />
                <span className={label}>Content plan</span>
              </Link>
              <Link
                to="/p/$projectId/delivery"
                params={{ projectId }}
                className={navLink}
                title="Delivery"
              >
                <Icon name="download" />
                <span className={label}>Delivery</span>
              </Link>
            </>
          ) : (
            <Link to="/start" className={navLink} title="Set up a project">
              <Icon name="plus" />
              <span className={label}>Set up a project</span>
            </Link>
          )}
        </nav>
        {projectId && <ThreadList projectId={projectId} labelClass={label} />}
        <div className="mt-auto border-t border-border p-2">
          <UserMenu
            name={me.user.name || me.user.email}
            email={me.user.email}
            labelClass={label}
            onSignOut={signOut}
          />
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="relative z-10 flex h-10 items-center gap-2 border-b border-border px-3 md:px-4">
          <button
            type="button"
            aria-label="Open navigation"
            className="grid size-7 place-items-center rounded-md hover:bg-primary-soft md:hidden"
            onClick={() => setDrawer(true)}
          >
            <Icon name="menu" />
          </button>
          <button
            type="button"
            aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'}
            aria-expanded={!collapsed}
            className="hidden size-7 place-items-center rounded-md hover:bg-primary-soft md:grid"
            onClick={toggleCollapsed}
          >
            <Icon name="panel" />
          </button>
          <nav aria-label="Breadcrumb" className="min-w-0 font-mono text-[12px] text-muted">
            <ol className="flex min-w-0 items-center gap-1.5">
              {crumbs.map((crumb, i) => (
                <li
                  key={crumb}
                  aria-current={i === crumbs.length - 1 ? 'page' : undefined}
                  className={cn(
                    'truncate',
                    i === crumbs.length - 1 && 'text-foreground',
                    i < crumbs.length - 1 && "after:ml-1.5 after:content-['/']",
                  )}
                >
                  {crumb}
                </li>
              ))}
            </ol>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <SearchPalette projectId={projectId} />
            <Inbox />
          </div>
        </div>
        <main className="mx-auto w-full max-w-[1348px] px-4 py-6 sm:px-12 sm:py-8">
          <Outlet />
        </main>
      </div>
      {settings && <SettingsModal page={settings} me={me} />}
    </div>
  )
}

function UserMenu({
  name,
  email,
  labelClass,
  onSignOut,
}: {
  name: string
  email: string
  labelClass: string
  onSignOut: () => void
}) {
  const [open, setOpen] = useState(false)
  const theme = useTheme()
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !root.current?.contains(e.target as Node)
      )
        setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  const item =
    'flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm hover:bg-primary-soft'

  return (
    <div ref={root} className="relative">
      {open && (
        <div
          role="menu"
          aria-label="User menu"
          className="absolute bottom-full left-0 z-40 mb-2 w-56 rounded-lg border border-border bg-card p-1 text-foreground shadow-popover"
        >
          <div className="px-2.5 py-2">
            <p className="truncate font-medium">{name}</p>
            {name !== email && <p className="truncate text-muted">{email}</p>}
          </div>
          <fieldset className="border-t border-border py-1">
            <legend className="label-mono px-2.5 py-1">Theme</legend>
            {THEMES.map((t) => (
              <MenuButton
                key={t.id}
                className={item}
                checked={theme === t.id}
                onClick={() => setTheme(t.id)}
              >
                <Icon name={t.icon} />
                {t.label}
              </MenuButton>
            ))}
          </fieldset>
          <div className="border-t border-border py-1">
            <Link
              to="."
              search={(prev) => ({ ...prev, settings: true, page: 'account' })}
              role="menuitem"
              className={item}
              onClick={() => setOpen(false)}
            >
              <Icon name="settings" />
              Settings
            </Link>
          </div>
          <div className="border-t border-border pt-1">
            <button
              type="button"
              role="menuitem"
              className={cn(item, 'text-danger')}
              onClick={onSignOut}
            >
              <Icon name="logout" />
              Sign out
            </button>
          </div>
        </div>
      )}
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        title={name}
        className="flex h-9 w-full items-center gap-2.5 rounded-md px-1.5 text-left hover:bg-primary-soft"
        onClick={() => setOpen(!open)}
      >
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-[11px] font-medium uppercase text-primary-foreground">
          {name.slice(0, 1)}
        </span>
        <span className={cn('min-w-0 flex-1 truncate text-sm text-foreground', labelClass)}>
          {name}
        </span>
        <Icon name="chevron" className={cn('rotate-180', labelClass)} />
      </button>
    </div>
  )
}

function MenuButton({
  checked,
  className,
  onClick,
  children,
}: {
  checked: boolean
  className: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      className={className}
      onClick={onClick}
    >
      {children}
      {checked && <Icon name="check" className="ml-auto" />}
    </button>
  )
}

/** Rename or delete the current project. Delete asks for the name first, then archives it. */
function JarActions({ projectId, name }: { projectId: string; name: string }) {
  return (
    <Popover label={<Icon name="settings" />} title="Project actions" className="w-64">
      {(close) => <JarMenu projectId={projectId} name={name} close={close} />}
    </Popover>
  )
}

/** Mounts on each open, so every open starts at the menu. */
function JarMenu({
  projectId,
  name,
  close,
}: {
  projectId: string
  name: string
  close: () => void
}) {
  const navigate = useNavigate()
  const [mode, setMode] = useState<'menu' | 'rename' | 'delete'>('menu')
  const [draft, setDraft] = useState(name)
  const path = `/v1/projects/${projectId}`
  const rename = useMutation({
    mutationFn: () => api(path, { method: 'PATCH', body: JSON.stringify({ name: draft }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['projects'] }),
  })
  const remove = useMutation({
    mutationFn: () => api(path, { method: 'DELETE' }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['projects'] })
      queryClient.removeQueries({ queryKey: ['me'] })
      await navigate({ to: '/' })
    },
  })
  const failed = rename.error ?? remove.error
  const item =
    'flex h-8 w-full items-center gap-2.5 rounded-md px-2.5 text-left hover:bg-primary-soft'

  function submit(e: FormEvent) {
    e.preventDefault()
    rename.mutate(undefined, { onSuccess: close })
  }
  return mode === 'rename' ? (
    <form onSubmit={submit} className="flex flex-col gap-2 p-2">
      <label htmlFor="jar-name" className="label-mono">
        Project name
      </label>
      <Input
        id="jar-name"
        value={draft}
        maxLength={80}
        onChange={(e) => setDraft(e.target.value)}
      />
      {failed && (
        <p role="alert" className="text-danger">
          {errorText(failed)}
        </p>
      )}
      <Button type="submit" size="sm" disabled={!draft.trim() || rename.isPending}>
        {rename.isPending ? 'Saving…' : 'Rename'}
      </Button>
    </form>
  ) : mode === 'delete' ? (
    <div className="flex flex-col gap-2 p-2">
      <p>
        Delete <span className="font-medium">{name}</span>? It leaves every list, and its data stays
        stored.
      </p>
      {failed && (
        <p role="alert" className="text-danger">
          {errorText(failed)}
        </p>
      )}
      <div className="flex gap-2">
        <Button size="sm" variant="outline" onClick={() => setMode('menu')}>
          Cancel
        </Button>
        <Button
          size="sm"
          className="bg-danger text-white"
          disabled={remove.isPending}
          onClick={() => remove.mutate()}
        >
          {remove.isPending ? 'Deleting…' : 'Delete project'}
        </Button>
      </div>
    </div>
  ) : (
    <div className="p-1">
      <button type="button" className={item} onClick={() => setMode('rename')}>
        Rename
      </button>
      <button type="button" className={cn(item, 'text-danger')} onClick={() => setMode('delete')}>
        Delete
      </button>
    </div>
  )
}
