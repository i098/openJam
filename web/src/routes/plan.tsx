// The Content plan: the project's ranked actions, with kind tabs, a status filter and a row menu.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Loading, Problem, TableBox, Td, th } from '@/components/ui/kit'
import { ChoiceMenu, Popover } from '@/components/ui/popover'
import { api } from '@/lib/api'
import type { components } from '@/lib/api-types'
import { cn } from '@/lib/cn'
import { ago } from '@/routes/analytics/overview'
import { shellRoute } from '@/routes/shell'

type Action = components['schemas']['Action']
type Actions = components['schemas']['Actions']
type ResearchState = components['schemas']['ResearchState']
type ResearchRequest = components['schemas']['ResearchRequest']

const KINDS = [
  { id: 'new_page', label: 'New page' },
  { id: 'page_edit', label: 'Page edit' },
  { id: 'technical', label: 'Technical' },
  { id: 'outreach', label: 'Outreach' },
  { id: 'community', label: 'Community' },
] as const
type Kind = (typeof KINDS)[number]['id']

const STATUS_LABELS: Record<string, string> = {
  suggested: 'To do',
  in_progress: 'Started',
  sent: 'Sent',
  done: 'Done',
  verified: 'Verified',
  unverified: 'Not verified',
  dismissed: 'Dismissed',
  superseded: 'Replaced',
}
type Status = keyof typeof STATUS_LABELS
// The default view leaves out dismissed and replaced actions.
const OPEN = Object.keys(STATUS_LABELS).filter((s) => s !== 'dismissed' && s !== 'superseded')

/** Actions per kind, plus `all`, so each tab shows its count before you open it. */
function kindCounts(actions: Action[]): Record<string, number> {
  const counts: Record<string, number> = { all: actions.length }
  for (const k of KINDS) counts[k.id] = 0
  for (const a of actions) counts[a.kind] = (counts[a.kind] ?? 0) + 1
  return counts
}

type PlanSearch = { kind?: Kind; status?: Status }

export const planRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/p/$projectId/plan',
  validateSearch: (s: Record<string, unknown>): PlanSearch => ({
    kind: KINDS.find((k) => k.id === s.kind)?.id,
    status: typeof s.status === 'string' && s.status in STATUS_LABELS ? s.status : undefined,
  }),
  component: Plan,
})

function Plan() {
  const { kind, status } = planRoute.useSearch()
  const navigate = useNavigate()
  // shortcut: one page of at most 100 actions, counted in the browser; page with `cursor` once plans grow past 100.
  const list = useQuery({
    queryKey: ['actions', status],
    queryFn: () => api<Actions>(`/v1/actions?limit=100&status=${status ?? OPEN.join(',')}`),
  })
  const actions = list.data?.actions ?? []
  const counts = kindCounts(actions)
  const shown = kind ? actions.filter((a) => a.kind === kind) : actions
  const byStatus = list.data?.countsByStatus ?? {}
  const openCount = OPEN.reduce((n, s) => n + (byStatus[s] ?? 0), 0)

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h1>Content plan</h1>
        <Research />
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div
          role="tablist"
          aria-label="Action kind"
          className="flex overflow-x-auto border-b border-border"
        >
          {[{ id: undefined, label: 'All' }, ...KINDS].map((k) => (
            <button
              key={k.label}
              type="button"
              role="tab"
              aria-selected={kind === k.id}
              onClick={() => navigate({ to: '.', search: (prev) => ({ ...prev, kind: k.id }) })}
              className="-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent px-2.5 py-2 text-muted hover:text-foreground aria-selected:border-primary aria-selected:font-medium aria-selected:text-foreground"
            >
              {k.label}
              <span className="font-mono text-xs text-muted">{counts[k.id ?? 'all']}</span>
            </button>
          ))}
        </div>
        <ChoiceMenu
          label={status ? STATUS_LABELS[status] : 'Open actions'}
          value={status}
          options={[
            { id: undefined, label: `Open actions (${openCount})` },
            ...Object.entries(STATUS_LABELS).map(([id, label]) => ({
              id,
              label: `${label} (${byStatus[id] ?? 0})`,
            })),
          ]}
          onChange={(id) => navigate({ to: '.', search: (prev) => ({ ...prev, status: id }) })}
        />
      </div>

      {list.isPending && <Loading />}
      {list.error && <Problem error={list.error} />}
      {list.data &&
        (shown.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-6 py-10 text-center text-muted">
            No actions here. Research again to fill the plan.
          </p>
        ) : (
          <TableBox>
            <thead>
              <tr>
                <th className={th}>Action</th>
                <th className={th}>Status</th>
                <th className={th}>Next step</th>
                <th className={th}>
                  <span className="sr-only">Menu</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((a) => (
                <Row key={a.id} action={a} />
              ))}
            </tbody>
          </TableBox>
        ))}
    </div>
  )
}

function Row({ action }: { action: Action }) {
  const client = useQueryClient()
  const change = useMutation({
    mutationFn: (path: string) =>
      api(`/v1/actions/${action.id}/${path}`, { method: 'POST', body: '{}' }),
    onSettled: () => client.invalidateQueries({ queryKey: ['actions'] }),
  })
  const kindLabel = KINDS.find((k) => k.id === action.kind)?.label ?? action.kind
  const closed = action.status === 'dismissed' || action.status === 'superseded'
  const items = [
    { path: 'start', label: 'Mark started', hidden: closed || action.status !== 'suggested' },
    { path: 'completion', label: 'Mark done', hidden: closed || action.status === 'done' },
    { path: 'dismissal', label: 'Dismiss', hidden: closed },
  ].filter((i) => !i.hidden)
  return (
    <tr className={cn(change.isPending && 'opacity-60')}>
      <Td className="max-w-xl max-sm:block">
        <p className="font-medium">{action.title}</p>
        <p className="text-xs text-muted">
          {kindLabel} · {action.impact[0]?.toUpperCase()}
          {action.impact.slice(1)} impact
        </p>
        <p className="truncate text-xs text-muted">{action.why}</p>
        {change.error && <Problem error={change.error} />}
      </Td>
      <Td label="Status">
        <span
          className={cn(
            'inline-flex whitespace-nowrap rounded-md border px-1.5 py-0.5 text-xs font-medium',
            action.status === 'suggested'
              ? 'border-border bg-surface'
              : closed
                ? 'border-border text-muted'
                : action.status === 'unverified'
                  ? 'border-warning/30 bg-warning/10 text-warning'
                  : 'border-success/30 bg-success/10 text-success',
          )}
        >
          {STATUS_LABELS[action.status] ?? action.status}
        </span>
      </Td>
      <Td label="Next step" className="text-muted">
        {action.nextStep}
      </Td>
      <Td className="text-right">
        {items.length > 0 && (
          <Popover
            label={<span className="sr-only">More actions</span>}
            className="left-auto right-0"
          >
            {(close) => (
              <div role="menu">
                {items.map((i) => (
                  <button
                    key={i.path}
                    type="button"
                    role="menuitem"
                    className="flex h-8 w-full items-center rounded-md px-2.5 text-left text-sm hover:bg-primary-soft"
                    onClick={() => {
                      change.mutate(i.path)
                      close()
                    }}
                  >
                    {i.label}
                  </button>
                ))}
              </div>
            )}
          </Popover>
        )}
      </Td>
    </tr>
  )
}

/** "Researched …" with a Research again button; the dialog confirms, then shows the run. */
function Research() {
  const client = useQueryClient()
  const dialog = useRef<HTMLDialogElement>(null)
  const state = useQuery({
    queryKey: ['research'],
    queryFn: () => api<ResearchState>('/v1/research'),
    // Poll while a run is in flight, then reload the plan it rewrote.
    refetchInterval: (q) => (q.state.data?.state === 'running' ? 5_000 : false),
  })
  const start = useMutation({
    mutationFn: () => api<ResearchRequest>('/v1/research-requests', { method: 'POST', body: '{}' }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['research'] }),
  })
  const running = state.data?.state === 'running'
  const wasRunning = useRef(false)
  useEffect(() => {
    if (wasRunning.current && !running) client.invalidateQueries({ queryKey: ['actions'] })
    wasRunning.current = running
  }, [running, client])

  const data = state.data
  const blocked = data?.manual.blockedBy
  const latest = data?.latest
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-muted">
      <span role="status">
        {running && data?.inFlight
          ? `Researching since ${ago(data.inFlight.requestedAt)}…`
          : latest?.outcome === 'failed'
            ? `Last research failed${latest.failureMessage ? `: ${latest.failureMessage}` : ''}.`
            : latest?.finishedAt
              ? `Researched ${new Date(latest.finishedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.`
              : data && 'Not researched yet.'}
      </span>
      <Button
        size="sm"
        variant="outline"
        className="gap-1.5 text-foreground"
        disabled={!data || running}
        onClick={() => dialog.current?.showModal()}
      >
        {running && <Icon name="refresh" className="size-3.5 animate-spin" />}
        {running ? 'Researching' : 'Research again'}
      </Button>
      {state.error && <Problem error={state.error} />}
      <dialog
        ref={dialog}
        aria-labelledby="research-title"
        className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-lg border border-border bg-card p-5 text-foreground shadow-popover backdrop:bg-foreground/50"
      >
        <h2 id="research-title">Research again?</h2>
        <p className="mt-1 text-sm text-muted">
          Jam reads the answers to your tracked prompts again and rewrites the content plan. It
          takes about ten minutes.
        </p>
        {blocked === 'first_scan_running' && (
          <p className="mt-2 text-sm">
            The first scan has not finished. Research reads its answers.
          </p>
        )}
        {start.error && <Problem error={start.error} />}
        <form method="dialog" className="mt-4 flex justify-end gap-2">
          <Button variant="outline">Cancel</Button>
          <Button
            type="button"
            disabled={!!blocked || start.isPending}
            onClick={() => start.mutate(undefined, { onSuccess: () => dialog.current?.close() })}
          >
            {start.isPending ? 'Starting…' : 'Research again'}
          </Button>
        </form>
      </dialog>
    </div>
  )
}
