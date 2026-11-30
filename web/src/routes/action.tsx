// One Content plan action: the brief, the evidence behind it, and the change Jam prepared.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createRoute, Link } from '@tanstack/react-router'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Card, Loading, Pill, Problem } from '@/components/ui/kit'
import { api } from '@/lib/api'
import type { components } from '@/lib/api-types'
import { lineDiff } from '@/lib/diff'
import { STATUS_LABELS, STATUS_TONES } from '@/lib/views'
import { ago } from '@/routes/analytics/overview'
import { shellRoute } from '@/routes/shell'

type ActionDetail = components['schemas']['ActionDetail']
type ContentItem = components['schemas']['ContentItem']
type Revision = components['schemas']['Revision']
type Question = { promptId?: string; text: string }

const REASONS: Record<string, string> = {
  closed: 'The action is closed.',
  already_drafted: 'Jam already prepared this change.',
  not_jam_work: 'This work happens off your site. Copy the prompt to your agent.',
  needs_github: 'Connect GitHub so Jam can change your site.',
  no_page: 'Jam has no page to write for this action yet.',
}
const TABS = ['Details', 'Progress', 'Sources', 'History'] as const
const EVENTS: Record<string, string> = {
  started: 'Started',
  sent: 'Sent',
  done: 'Reported done',
  verified: 'Verified',
  unverified: 'Check failed',
  dismissed: 'Dismissed',
  restored: 'Restored',
  superseded: 'Replaced by research',
}

export const actionRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/p/$projectId/plan/$actionId',
  component: ActionPage,
})

function ActionPage() {
  const { projectId, actionId } = actionRoute.useParams()
  const detail = useQuery({
    queryKey: ['action', actionId],
    queryFn: () => api<ActionDetail>(`/v1/actions/${actionId}`),
  })
  return (
    <div className="flex flex-col gap-5">
      <Link
        to="/p/$projectId/plan"
        params={{ projectId }}
        className="text-sm text-muted hover:text-foreground"
      >
        Back to content plan
      </Link>
      {detail.isPending && <Loading />}
      {detail.error && <Problem error={detail.error} />}
      {detail.data && <Body action={detail.data} />}
    </div>
  )
}

function Body({ action }: { action: ActionDetail }) {
  const client = useQueryClient()
  const [copied, setCopied] = useState(false)
  const [tab, setTab] = useState<(typeof TABS)[number]>('Details')
  const refresh = () => {
    client.invalidateQueries({ queryKey: ['action', action.id] })
    client.invalidateQueries({ queryKey: ['actions'] })
  }
  const send = useMutation({
    mutationFn: () =>
      api(`/v1/actions/${action.id}/executions`, { method: 'POST', body: '{"mode":"one_shot"}' }),
    onSuccess: () => setTab('Progress'),
    onSettled: refresh,
  })
  const questions = (Array.isArray(action.questions) ? action.questions : []) as Question[]
  const reason = action.notExecutableReason

  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="min-w-0">
          <h1 className="text-balance">{action.title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted">
            <Pill tone={STATUS_TONES[action.status] ?? 'good'}>
              {STATUS_LABELS[action.status] ?? action.status}
            </Pill>
            {action.kindLabel} · {action.impact[0]?.toUpperCase()}
            {action.impact.slice(1)} impact
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="gap-1.5"
              onClick={() =>
                navigator.clipboard.writeText(action.agentPrompt).then(
                  () => setCopied(true),
                  () => null,
                )
              }
            >
              <Icon name={copied ? 'check' : 'copy'} />
              {copied ? 'Copied' : 'Copy prompt'}
            </Button>
            <Button
              disabled={!action.executableByJam || send.isPending}
              onClick={() => send.mutate()}
            >
              {send.isPending ? 'Sending…' : 'Send to agent'}
            </Button>
          </div>
          {!action.executableByJam && reason && (
            <p className="text-xs text-muted">{REASONS[reason] ?? reason}</p>
          )}
          {send.isSuccess && (
            <p role="status" className="text-xs">
              Jam started on this.
            </p>
          )}
          {send.error && <Problem error={send.error} />}
        </div>
      </header>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-5">
          {action.contentId && (
            <Change contentId={action.contentId} kind={action.kind} onDone={refresh} />
          )}
          <Card title="Brief">
            <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">
              {action.agentPrompt}
            </pre>
          </Card>
          <Card title="Evidence">
            <h3 className="label-mono">Prompts this action should move</h3>
            {questions.length ? (
              <ul className="mt-1 mb-4 list-disc pl-5 text-sm">
                {questions.map((q) => (
                  <li key={q.promptId ?? q.text}>{q.text}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 mb-4 text-sm text-muted">No tracked prompts linked yet.</p>
            )}
            <h3 className="label-mono">What the answers show</h3>
            <List items={action.details} empty="Research left no findings." />
          </Card>
        </div>

        <aside className="min-w-0">
          <div role="tablist" aria-label="Action" className="flex border-b border-border">
            {TABS.map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className="-mb-px border-b-2 border-transparent px-3 py-2 text-muted hover:text-foreground aria-selected:border-primary aria-selected:font-medium aria-selected:text-foreground"
              >
                {t}
              </button>
            ))}
          </div>
          <div role="tabpanel" className="flex flex-col gap-4 pt-4 text-sm">
            {tab === 'Details' && (
              <>
                <Field label="Why">{action.why}</Field>
                <Field label="Evidence">
                  <List items={action.details} empty="None yet." />
                </Field>
                <Field label="Impact">
                  {action.impact[0]?.toUpperCase()}
                  {action.impact.slice(1)} impact
                </Field>
                {action.targetUrl && (
                  <Field label="Target page">
                    <a href={action.targetUrl} className="break-all underline">
                      {action.targetUrl.replace(/^https?:\/\//, '')}
                    </a>
                  </Field>
                )}
              </>
            )}
            {tab === 'Progress' && (
              <>
                <Field label="Status">{STATUS_LABELS[action.status] ?? action.status}</Field>
                <Field label="Next step">{action.nextStep}</Field>
                {action.check && (
                  <Field label="Last check">
                    <CheckResult check={action.check as Record<string, unknown>} />
                  </Field>
                )}
              </>
            )}
            {tab === 'Sources' && (
              <Field label="Pages research read">
                {action.sources.length ? (
                  <ul className="flex flex-col gap-1">
                    {action.sources.map((s) => (
                      <li key={s}>
                        <a href={s} className="break-all underline">
                          {s.replace(/^https?:\/\//, '')}
                        </a>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted">No sources recorded.</p>
                )}
              </Field>
            )}
            {tab === 'History' && (
              <ol className="flex flex-col gap-3">
                <li>
                  <p className="font-medium">Suggested by {action.source}</p>
                  <p className="text-xs text-muted">{ago(action.firstSeenAt)}</p>
                </li>
                {action.history.map((e) => (
                  <li key={e.id}>
                    <p className="font-medium">
                      {EVENTS[e.type] ?? e.type} · {e.actor}
                    </p>
                    <p className="text-xs text-muted">{ago(e.at)}</p>
                    {e.note && <p>{e.note}</p>}
                    {e.url && (
                      <a href={e.url} className="break-all underline">
                        {e.url}
                      </a>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>
        </aside>
      </div>
    </>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1 text-xs text-muted">{label}</p>
      {children}
    </div>
  )
}

function List({ items, empty }: { items: string[]; empty: string }) {
  if (!items.length) return <p className="text-sm text-muted">{empty}</p>
  return (
    <ul className="mt-1 list-disc pl-5 text-sm">
      {items.map((d) => (
        <li key={d}>{d}</li>
      ))}
    </ul>
  )
}

function CheckResult({ check }: { check: Record<string, unknown> }) {
  return (
    <p>
      {check.passed ? 'Passed' : 'Not passed'}
      {typeof check.evidence === 'string' && `: ${check.evidence}`}
    </p>
  )
}

/** The text a revision would put on the page, as the diff compares it. */
function pageText(r: Revision | undefined): string {
  if (!r) return ''
  return `# ${r.article.title}\n\n${r.article.bodyMarkdown}`
}

/** Jam's prepared change: a line diff against the revision it was written from, with Discard. */
function Change({
  contentId,
  kind,
  onDone,
}: {
  contentId: string
  kind: string
  onDone: () => void
}) {
  const client = useQueryClient()
  const { projectId } = actionRoute.useParams()
  const item = useQuery({
    queryKey: ['content', contentId],
    queryFn: () => api<ContentItem>(`/v1/content/${contentId}`),
  })
  const basisId = item.data?.currentRevision.basisRevisionId
  const basis = useQuery({
    queryKey: ['revision', contentId, basisId],
    queryFn: () => api<Revision>(`/v1/content/${contentId}/revisions/${basisId}`),
    enabled: !!basisId,
  })
  const discard = useMutation({
    mutationFn: () => api(`/v1/content/${contentId}`, { method: 'DELETE' }),
    onSettled: () => {
      client.invalidateQueries({ queryKey: ['content', contentId] })
      onDone()
    },
  })
  if (item.isPending || (basisId && basis.isPending)) return <Loading label="Loading the change" />
  if (item.error || basis.error) return <Problem error={item.error ?? basis.error} />
  const discarded = item.data.content.state === 'discarded'
  const lines = lineDiff(pageText(basis.data), pageText(item.data.currentRevision))
  return (
    <Card
      title={discarded ? 'Change discarded' : 'Change ready'}
      action={
        <span className="flex gap-2">
          <Link
            to="/p/$projectId/content/$contentId"
            params={{ projectId, contentId }}
            className="inline-flex h-7 items-center rounded-md border border-border px-2 text-sm font-medium hover:bg-primary-soft"
          >
            Open in editor
          </Link>
          {!discarded && (
            <Button
              size="sm"
              variant="outline"
              disabled={discard.isPending}
              onClick={() => discard.mutate()}
            >
              {discard.isPending ? 'Discarding…' : 'Discard'}
            </Button>
          )}
        </span>
      }
    >
      <p className="mb-2 text-sm text-muted">
        {kind === 'page_edit' ? 'Edit to the page' : 'New page'} · {item.data.currentRevision.title}
      </p>
      {discard.error && <Problem error={discard.error} />}
      <pre className="max-h-[32rem] overflow-auto rounded-md border border-border font-mono text-xs leading-5">
        {lines.map((l, n) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: diff lines repeat; their order is the identity
            key={n}
            className={
              l.op === '+'
                ? 'bg-success/10 text-success'
                : l.op === '-'
                  ? 'bg-danger/10 text-danger'
                  : 'text-muted'
            }
          >
            <span className="select-none px-2">{l.op}</span>
            {l.text || ' '}
          </div>
        ))}
      </pre>
    </Card>
  )
}
