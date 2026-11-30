// The bell inbox in the shell and the Notifications settings page over `/v1/notification-rules`.

import { useMutation, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type FormEvent, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Input } from '@/components/ui/input'
import { Loading, Problem } from '@/components/ui/kit'
import { Popover } from '@/components/ui/popover'
import { api, queryClient } from '@/lib/api'
import type { components } from '@/lib/api-types'
import { cn } from '@/lib/cn'

type Notification = components['schemas']['Notification']
type NotificationList = components['schemas']['NotificationList']
type Rule = components['schemas']['NotificationRule']

/** Event types the inbox names. Others show their raw type. */
export const KINDS: Record<string, string> = {
  'scan.complete': 'Scan finished',
  'visibility.changed': 'Visibility changed',
  'actions.created': 'New actions',
  'delivery.succeeded': 'Delivery sent',
  'delivery.failed': 'Delivery failed',
}

export const CATEGORIES: Record<string, { label: string; hint: string }> = {
  action_required: { label: 'Action required', hint: 'Something waits for you, like a review.' },
  error: { label: 'Errors', hint: 'A scan, research run or delivery failed.' },
  status_update: { label: 'Status updates', hint: 'Work started or changed state.' },
  insight: { label: 'Insights', hint: 'Visibility moved or new actions came in.' },
  completion: { label: 'Run complete', hint: 'A scan or research run finished.' },
}

export function notificationTitle(n: Pick<Notification, 'kind' | 'body'>): string {
  if (n.kind.startsWith('batch.')) {
    const count = typeof n.body === 'object' && n.body && 'count' in n.body ? n.body.count : 0
    const category = CATEGORIES[n.kind.slice(6)]?.label ?? n.kind.slice(6)
    return `${count} ${category.toLowerCase()} updates`
  }
  return KINDS[n.kind] ?? n.kind
}

const ago = (value: string) => {
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 1440) return `${Math.round(minutes / 60)}h`
  return new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium' })
}

const INBOX = ['notifications']

/** Refresh the inbox when the workspace event stream sends an event. */
function useEventStream() {
  useEffect(() => {
    const source = new EventSource('/v1/events/stream')
    let timer: ReturnType<typeof setTimeout> | undefined
    // The server turns an event into inbox rows a moment later, so wait before refetching.
    const refresh = () => {
      clearTimeout(timer)
      timer = setTimeout(() => queryClient.invalidateQueries({ queryKey: INBOX }), 1500)
    }
    // shortcut: EventSource sees only named types it listens for; add a type to KINDS to hear it.
    for (const kind of Object.keys(KINDS)) source.addEventListener(kind, refresh)
    source.onmessage = refresh
    return () => {
      clearTimeout(timer)
      source.close()
    }
  }, [])
}

export function Inbox() {
  useEventStream()
  const inbox = useQuery({
    queryKey: INBOX,
    queryFn: () => api<NotificationList>('/v1/notifications'),
  })
  const markRead = useMutation({
    mutationFn: (ids?: string[]) =>
      api('/v1/notifications/read', { method: 'POST', body: JSON.stringify(ids ? { ids } : {}) }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: INBOX }),
  })
  const unread = inbox.data?.unreadCount ?? 0
  const list = inbox.data?.notifications ?? []

  return (
    <Popover
      title={unread ? `Inbox, ${unread} unread` : 'Inbox'}
      className="left-auto right-0 w-80 p-0"
      label={
        <>
          <Icon name="bell" />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] font-medium text-primary-foreground">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </>
      }
    >
      {(close) => (
        <div>
          <div className="flex h-10 items-center justify-between border-b border-border px-3">
            <span className="font-medium">Inbox</span>
            {unread > 0 && (
              <button
                type="button"
                className="whitespace-nowrap text-sm text-muted hover:text-foreground"
                onClick={() => markRead.mutate(undefined)}
              >
                Mark all read
              </button>
            )}
          </div>
          {inbox.isPending ? (
            <div className="px-3">
              <Loading />
            </div>
          ) : inbox.isError ? (
            <div className="p-3">
              <Problem error={inbox.error} />
            </div>
          ) : list.length === 0 ? (
            <p className="px-3 py-8 text-center text-muted">No notifications yet</p>
          ) : (
            <ul className="max-h-96 overflow-y-auto">
              {list.map((n) => (
                <li key={n.id} className="border-b border-border last:border-0">
                  <button
                    type="button"
                    disabled={!!n.readAt}
                    className="flex w-full items-start gap-2.5 px-3 py-2.5 text-left hover:bg-primary-soft disabled:cursor-default"
                    onClick={() => markRead.mutate([n.id])}
                  >
                    <span
                      className={cn(
                        'mt-1.5 size-2 shrink-0 rounded-full',
                        n.readAt ? 'bg-transparent' : 'bg-primary',
                      )}
                    />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block truncate', !n.readAt && 'font-medium')}>
                        {notificationTitle(n)}
                      </span>
                      <span className="label-mono">
                        {CATEGORIES[n.category ?? '']?.label ?? n.category} · {ago(n.createdAt)}
                      </span>
                    </span>
                    <span className="sr-only">{n.readAt ? 'Read' : 'Unread, mark read'}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="border-t border-border p-1">
            <Link
              to="."
              search={(prev) => ({ ...prev, settings: true, page: 'notifications' })}
              className="flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-primary-soft"
              onClick={close}
            >
              <Icon name="settings" />
              Notification settings
            </Link>
          </div>
        </div>
      )}
    </Popover>
  )
}

const RULES = ['notification-rules']

/** A category with no stored rule gets this one from the API. */
function isDefault(r: Rule) {
  return (
    r.isActive &&
    !r.batchingEnabled &&
    r.batchWindowMinutes === 60 &&
    !r.quietHours &&
    r.channels.length === 2
  )
}

export function NotificationsPage() {
  const rules = useQuery({
    queryKey: RULES,
    queryFn: () => api<{ rules: Rule[] }>('/v1/notification-rules'),
  })
  const [editing, setEditing] = useState<string | null>(null)

  if (rules.isPending) return <Loading />
  if (rules.isError) return <Problem error={rules.error} />
  return (
    <div className="flex flex-col">
      <p className="pb-5">
        Each category goes to the in-app inbox, your webhooks, or both. A category without its own
        rule uses the default: on, both channels, no batching, no quiet hours.
      </p>
      {rules.data.rules.map((rule) =>
        editing === rule.category ? (
          <RuleForm key={rule.category} rule={rule} onDone={() => setEditing(null)} />
        ) : (
          <RuleRow key={rule.category} rule={rule} onEdit={() => setEditing(rule.category)} />
        ),
      )}
    </div>
  )
}

function RuleRow({ rule, onEdit }: { rule: Rule; onEdit: () => void }) {
  const meta = CATEGORIES[rule.category]
  const custom = !isDefault(rule)
  const reset = useMutation({
    mutationFn: () => api(`/v1/notification-rules/${rule.category}`, { method: 'DELETE' }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: RULES }),
  })
  const summary = !rule.isActive
    ? 'Off'
    : [
        rule.channels.includes('chat') && 'Inbox',
        rule.channels.includes('webhook') && 'Webhook',
        rule.batchingEnabled && `batched ${rule.batchWindowMinutes} min`,
        rule.quietHours && `quiet ${rule.quietHours.start}–${rule.quietHours.end}`,
      ]
        .filter(Boolean)
        .join(' · ') || 'No channel'

  return (
    <section
      aria-label={meta?.label ?? rule.category}
      className="flex flex-col gap-3 border-t border-border py-5 sm:flex-row sm:items-center sm:justify-between"
    >
      <div>
        <h3 className="text-base font-medium">
          {meta?.label ?? rule.category}
          <span className="label-mono ml-2">{custom ? 'Custom' : 'Default'}</span>
        </h3>
        <p className="mt-0.5 text-muted">{meta?.hint}</p>
        <p className="mt-1 text-sm">{summary}</p>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" onClick={onEdit}>
          {custom ? 'Edit' : 'Create rule'}
        </Button>
        {custom && (
          <Button variant="ghost" disabled={reset.isPending} onClick={() => reset.mutate()}>
            Delete rule
          </Button>
        )}
      </div>
    </section>
  )
}

function RuleForm({ rule, onDone }: { rule: Rule; onDone: () => void }) {
  const [draft, setDraft] = useState(rule)
  const [quiet, setQuiet] = useState(
    rule.quietHours ?? {
      start: '22:00',
      end: '07:00',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
  )
  const [quietOn, setQuietOn] = useState(!!rule.quietHours)
  const save = useMutation({
    mutationFn: () =>
      api<Rule>(`/v1/notification-rules/${rule.category}`, {
        method: 'PATCH',
        body: JSON.stringify({
          channels: draft.channels,
          isActive: draft.isActive,
          batchingEnabled: draft.batchingEnabled,
          batchWindowMinutes: draft.batchWindowMinutes,
          quietHours: quietOn ? quiet : null,
        }),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: RULES })
      onDone()
    },
  })
  const channel = (id: string, on: boolean) =>
    setDraft({
      ...draft,
      channels: on ? [...draft.channels, id] : draft.channels.filter((c) => c !== id),
    })
  const label = CATEGORIES[rule.category]?.label ?? rule.category
  const id = (name: string) => `${rule.category}-${name}`
  const check = 'size-4 accent-[var(--color-primary)]'

  function submit(event: FormEvent) {
    event.preventDefault()
    save.mutate()
  }

  return (
    <form
      aria-label={`${label} rule`}
      onSubmit={submit}
      className="flex flex-col gap-4 border-t border-border py-5"
    >
      <h3 className="text-base font-medium">{label}</h3>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          className={check}
          checked={draft.isActive}
          onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })}
        />
        Send these notifications
      </label>
      <fieldset className="flex flex-wrap gap-4" disabled={!draft.isActive}>
        <legend className="label-mono pb-1.5">Channels</legend>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className={check}
            checked={draft.channels.includes('chat')}
            onChange={(e) => channel('chat', e.target.checked)}
          />
          In-app inbox
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className={check}
            checked={draft.channels.includes('webhook')}
            onChange={(e) => channel('webhook', e.target.checked)}
          />
          Webhooks
        </label>
      </fieldset>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className={check}
            checked={draft.batchingEnabled}
            onChange={(e) => setDraft({ ...draft, batchingEnabled: e.target.checked })}
          />
          Merge inbox items that arrive within
        </label>
        <Input
          id={id('window')}
          aria-label="Batch window in minutes"
          type="number"
          min={1}
          max={1440}
          className="w-20"
          disabled={!draft.batchingEnabled}
          value={draft.batchWindowMinutes}
          onChange={(e) => setDraft({ ...draft, batchWindowMinutes: Number(e.target.value) })}
        />
        minutes
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className={check}
            checked={quietOn}
            onChange={(e) => setQuietOn(e.target.checked)}
          />
          Hold webhooks from
        </label>
        <Input
          aria-label="Quiet hours start"
          type="time"
          className="w-28"
          disabled={!quietOn}
          value={quiet.start}
          onChange={(e) => setQuiet({ ...quiet, start: e.target.value })}
        />
        to
        <Input
          aria-label="Quiet hours end"
          type="time"
          className="w-28"
          disabled={!quietOn}
          value={quiet.end}
          onChange={(e) => setQuiet({ ...quiet, end: e.target.value })}
        />
        <Input
          aria-label="Time zone"
          className="w-44"
          disabled={!quietOn}
          value={quiet.timezone}
          onChange={(e) => setQuiet({ ...quiet, timezone: e.target.value })}
        />
      </div>
      {save.isError && <Problem error={save.error} />}
      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending}>
          Save rule
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  )
}
