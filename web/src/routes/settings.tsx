// The settings modal: `?settings=true&page=<name>` on any shell page. Later slices add pages to PAGES.

import { useMutation, useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Icon, type IconName } from '@/components/ui/icon'
import { Input } from '@/components/ui/input'
import { Loading, Problem, TableBox, Td, th } from '@/components/ui/kit'
import { api, type Me, queryClient } from '@/lib/api'
import type { components } from '@/lib/api-types'
import { cn } from '@/lib/cn'
import { setTheme, type Theme, useTheme } from '@/lib/theme'
import { BrandPage, ContextPage } from '@/routes/brand'
import { NotificationsPage } from '@/routes/notifications'
import { IntegrationsPage, UsagePage } from '@/routes/workspace'

type ApiKeySummary = components['schemas']['ApiKeySummary']
type IssuedApiKey = components['schemas']['IssuedApiKey']

const PAGES = {
  account: {
    label: 'Account',
    icon: 'user',
    blurb: 'Your profile on this workspace.',
    render: (me) => <AccountPage me={me} />,
  },
  notifications: {
    label: 'Notifications',
    icon: 'bell',
    blurb: 'Choose which events reach your inbox and your webhooks.',
    render: () => <NotificationsPage />,
  },
  appearance: {
    label: 'Appearance',
    icon: 'sun',
    blurb: 'Choose how openJam looks on this device.',
    render: () => <AppearancePage />,
  },
  brand: {
    label: 'Brand profile',
    icon: 'panel',
    blurb: 'How agents describe your brand, and the competitors they compare you with.',
    render: (me) => <BrandPage me={me} />,
  },
  context: {
    label: 'Context',
    icon: 'prompts',
    blurb: 'Standing rules and background text that every agent run reads.',
    render: (me) => <ContextPage me={me} />,
  },
  integrations: {
    label: 'Integrations',
    icon: 'code',
    blurb: 'Services that openJam connects to.',
    render: (me) => <IntegrationsPage me={me} />,
  },
  usage: {
    label: 'Usage',
    icon: 'dashboard',
    blurb: 'What this workspace spent, row by row from the usage ledger.',
    render: () => <UsagePage />,
  },
  developer: {
    label: 'Developer',
    icon: 'code',
    blurb: 'API keys for the openJam /v1 API.',
    render: () => <DeveloperPage />,
  },
} satisfies Record<
  string,
  { label: string; icon: IconName; blurb: string; render: (me: Me) => ReactNode }
>

export type SettingsPage = keyof typeof PAGES

const GROUPS: { label: string; pages: SettingsPage[] }[] = [
  { label: 'User', pages: ['account', 'notifications', 'appearance'] },
  { label: 'Workspace', pages: ['integrations', 'brand', 'context', 'usage', 'developer'] },
]

export function validateSettingsSearch(s: Record<string, unknown>): {
  settings?: true
  page?: SettingsPage
} {
  return {
    settings: s.settings === true || s.settings === 'true' ? true : undefined,
    page: (Object.keys(PAGES) as SettingsPage[]).find((id) => id === s.page),
  }
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])'

export function SettingsModal({ page, me }: { page: SettingsPage; me: Me }) {
  const navigate = useNavigate()
  const dialog = useRef<HTMLDivElement>(null)
  const [navOpen, setNavOpen] = useState(false)

  const close = () =>
    navigate({ to: '.', search: (prev) => ({ ...prev, settings: undefined, page: undefined }) })

  // Escape closes. Tab stays inside the dialog, even when a disabled button dropped focus to <body>.
  // biome-ignore lint/correctness/useExhaustiveDependencies: close only wraps navigate
  useEffect(() => {
    const before = document.activeElement
    dialog.current?.focus()
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key === 'Escape') return close()
      if (e.key !== 'Tab' || !dialog.current) return
      const items = [...dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.offsetParent !== null,
      )
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (!first || !last) return
      if (!dialog.current.contains(active) || active === dialog.current) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      } else if (e.shiftKey ? active === first : active === last) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      if (before instanceof HTMLElement) before.focus()
    }
  }, [navigate])

  const current = PAGES[page]
  return (
    <div className="fixed inset-0 z-50 sm:p-[4vh_4vw]">
      <button
        type="button"
        aria-label="Close settings"
        tabIndex={-1}
        className="absolute inset-0 cursor-default bg-foreground/50"
        onClick={close}
      />
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        tabIndex={-1}
        className="relative mx-auto flex h-full max-w-[1296px] overflow-hidden border border-border bg-background shadow-popover outline-none sm:rounded-lg"
      >
        <button
          type="button"
          aria-label="Close"
          className="absolute right-3 top-3 z-10 grid size-7 place-items-center rounded-md hover:bg-primary-soft"
          onClick={close}
        >
          <Icon name="close" />
        </button>
        <nav
          aria-label="Settings"
          className={cn(
            'w-full shrink-0 flex-col overflow-y-auto border-r border-border bg-sidebar px-2.5 py-5 md:flex md:w-60',
            navOpen ? 'flex' : 'hidden',
          )}
        >
          <h2 className="px-2.5 pb-2">Settings</h2>
          {GROUPS.map((group) => (
            <div key={group.label} className="pt-3">
              <p className="label-mono px-2.5 pb-1.5">{group.label}</p>
              {group.pages.map((id) => (
                <Link
                  key={id}
                  to="."
                  search={(prev) => ({ ...prev, settings: true, page: id })}
                  className="flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-primary-soft aria-[current=page]:bg-primary-soft aria-[current=page]:font-medium aria-[current=page]:text-foreground"
                  onClick={() => setNavOpen(false)}
                >
                  <Icon name={PAGES[id].icon} />
                  {PAGES[id].label}
                </Link>
              ))}
            </div>
          ))}
        </nav>
        <div className={cn('min-w-0 flex-1 overflow-y-auto', navOpen && 'max-md:hidden')}>
          <div className="flex h-12 items-center gap-2 border-b border-border px-3 md:hidden">
            <button
              type="button"
              aria-label="Settings pages"
              aria-expanded={navOpen}
              className="grid size-7 place-items-center rounded-md hover:bg-primary-soft"
              onClick={() => setNavOpen(true)}
            >
              <Icon name="menu" />
            </button>
            <span className="font-medium">Settings</span>
          </div>
          <div className="px-4 py-6 md:px-14 md:py-14">
            <h2 className="text-2xl/8 font-medium tracking-tight">{current.label}</h2>
            <p className="mt-1 text-muted">{current.blurb}</p>
            <div className="mt-8">{current.render(me)}</div>
          </div>
        </div>
      </div>
    </div>
  )
}

function Row({
  title,
  hint,
  htmlFor,
  children,
}: {
  title: string
  hint: string
  htmlFor?: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-3 border-t border-border py-5 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <label htmlFor={htmlFor} className="text-base font-medium">
          {title}
        </label>
        <p className="mt-0.5 text-muted">{hint}</p>
      </div>
      <div className="sm:w-80">{children}</div>
    </div>
  )
}

function AccountPage({ me }: { me: Me }) {
  const router = useRouter()
  const saved = me.user.name ?? ''
  const [name, setName] = useState(saved)
  const save = useMutation({
    mutationFn: () => api<Me>('/v1/me', { method: 'PATCH', body: JSON.stringify({ name }) }),
    onSuccess: async (next) => {
      queryClient.setQueryData(['me'], next)
      await router.invalidate()
    },
  })
  const dirty = name.trim() !== saved

  function submit(event: FormEvent) {
    event.preventDefault()
    save.mutate()
  }

  return (
    <form onSubmit={submit}>
      <Row title="Email" hint="Your sign-in address.">
        <p className="truncate">{me.user.email}</p>
      </Row>
      <Row title="Full name" hint="Your name as other people see it." htmlFor="full-name">
        <Input
          id="full-name"
          value={name}
          maxLength={80}
          autoComplete="name"
          onChange={(e) => {
            setName(e.target.value)
            save.reset()
          }}
        />
      </Row>
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
        <Button type="submit" disabled={!dirty || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
        {save.isSuccess && !dirty && <p role="status">Saved.</p>}
      </div>
      {save.error && (
        <div className="mt-3">
          <Problem error={save.error} />
        </div>
      )}
    </form>
  )
}

const THEME_LABELS: Record<Theme, string> = { light: 'Light', dark: 'Dark', system: 'System' }

function AppearancePage() {
  const theme = useTheme()
  return (
    <Row title="Color theme" hint="Pick light, dark, or follow your device." htmlFor="theme">
      <select
        id="theme"
        className="h-8 w-full rounded-md border border-input bg-card px-2 text-sm"
        value={theme}
        onChange={(e) => setTheme(e.target.value as Theme)}
      >
        {(Object.keys(THEME_LABELS) as Theme[]).map((id) => (
          <option key={id} value={id}>
            {THEME_LABELS[id]}
          </option>
        ))}
      </select>
    </Row>
  )
}

const date = (value: string) =>
  new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' })

function DeveloperPage() {
  const keys = useQuery({
    queryKey: ['api-keys'],
    queryFn: () => api<{ keys: ApiKeySummary[] }>('/v1/api-keys'),
  })
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [issued, setIssued] = useState<IssuedApiKey | null>(null)
  const [copied, setCopied] = useState(false)
  const [confirming, setConfirming] = useState<string | null>(null)

  const create = useMutation({
    mutationFn: () =>
      api<IssuedApiKey>('/v1/api-keys', { method: 'POST', body: JSON.stringify({ name }) }),
    onSuccess: (key) => {
      setIssued(key)
      setCopied(false)
      setCreating(false)
      setName('')
      keys.refetch()
    },
  })
  const revoke = useMutation({
    mutationFn: (id: string) => api(`/v1/api-keys/${id}`, { method: 'DELETE' }),
    onSettled: () => {
      setConfirming(null)
      keys.refetch()
    },
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    create.mutate()
  }

  async function copy(secret: string) {
    await navigator.clipboard.writeText(secret).then(
      () => setCopied(true),
      () => null,
    )
  }

  const list = keys.data?.keys ?? []
  return (
    <div className="flex flex-col gap-5">
      <p>
        Send a key as a bearer token to the <code className="font-mono">/v1</code> API. A key acts
        for the whole workspace, so keep it secret. Read the{' '}
        <a className="underline underline-offset-2" href="/openapi.json">
          API contract
        </a>
        .
      </p>
      {issued && (
        <section aria-label="New key" className="rounded-lg border border-border bg-card p-4">
          <p className="font-medium">Copy this key now. It is shown once.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <code
              data-testid="issued-key"
              className="min-w-0 flex-1 break-all rounded-md border border-border bg-surface px-2 py-1.5 font-mono"
            >
              {issued.key}
            </code>
            <Button variant="outline" onClick={() => copy(issued.key)}>
              <Icon name={copied ? 'check' : 'copy'} className="mr-1.5" />
              {copied ? 'Copied' : 'Copy'}
            </Button>
            <Button onClick={() => setIssued(null)}>Done</Button>
          </div>
        </section>
      )}
      {creating ? (
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <label htmlFor="key-name" className="flex min-w-48 flex-1 flex-col gap-1.5">
            Key name
            <Input
              id="key-name"
              value={name}
              maxLength={80}
              required
              placeholder="For example: CI deploy"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <Button type="submit" disabled={create.isPending || !name.trim()}>
            {create.isPending ? 'Creating…' : 'Create key'}
          </Button>
          <Button type="button" variant="outline" onClick={() => setCreating(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        list.length > 0 && (
          <div>
            <Button variant="outline" onClick={() => setCreating(true)}>
              Create API key
            </Button>
          </div>
        )
      )}
      {create.error && <Problem error={create.error} />}
      {revoke.error && <Problem error={revoke.error} />}
      {keys.isPending && <Loading />}
      {keys.error && <Problem error={keys.error} />}
      {keys.data && list.length === 0 && (
        <div className="flex flex-col items-center gap-3 rounded-lg border border-border px-4 py-10 text-center">
          <p>No API keys yet. Create one to start using the API.</p>
          {!creating && (
            <Button variant="outline" onClick={() => setCreating(true)}>
              Create API key
            </Button>
          )}
        </div>
      )}
      {list.length > 0 && (
        <TableBox>
          <thead>
            <tr>
              <th className={th}>Name</th>
              <th className={th}>Key</th>
              <th className={th}>Created</th>
              <th className={th}>Last used</th>
              <th className={th}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.map((key) => (
              <tr key={key.id}>
                <Td label="Name" className="font-medium">
                  {key.name}
                </Td>
                <Td label="Key" className="font-mono">
                  {key.keyPrefix}…
                </Td>
                <Td label="Created">{date(key.createdAt)}</Td>
                <Td label="Last used">{key.lastUsedAt ? date(key.lastUsedAt) : 'Never'}</Td>
                <Td className="sm:justify-end">
                  {key.revokedAt ? (
                    <span className="text-muted">Revoked {date(key.revokedAt)}</span>
                  ) : confirming === key.id ? (
                    <span className="flex gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="border-danger text-danger"
                        disabled={revoke.isPending}
                        onClick={() => revoke.mutate(key.id)}
                      >
                        Confirm revoke
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>
                        Cancel
                      </Button>
                    </span>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`Revoke ${key.name}`}
                      onClick={() => setConfirming(key.id)}
                    >
                      Revoke
                    </Button>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}
    </div>
  )
}
