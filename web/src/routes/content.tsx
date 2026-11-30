// The content editor: Markdown with a toolbar, the article fields, revisions, export and Make PR.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createRoute, Link } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Input } from '@/components/ui/input'
import { Card, Loading, Pill, Problem } from '@/components/ui/kit'
import { api } from '@/lib/api'
import type { components } from '@/lib/api-types'
import { applyFormat, FORMATS, type Format } from '@/lib/markdown'
import { ago } from '@/routes/analytics/overview'
import { shellRoute } from '@/routes/shell'

type ContentItem = components['schemas']['ContentItem']
type Revision = components['schemas']['Revision']
type Revisions = components['schemas']['Revisions']
type Article = components['schemas']['Article']
type Destinations = components['schemas']['Destinations']
type Deliveries = components['schemas']['Deliveries']
type AddedRevision = components['schemas']['AddedRevision']

export const DELIVERY_LABELS: Record<string, string> = {
  scheduled: 'Scheduled',
  in_review: 'PR open',
  live: 'Live',
  failed: 'Failed',
  cancelled: 'Cancelled',
}
export const DELIVERY_TONES: Record<string, 'neutral' | 'good' | 'warn' | 'bad'> = {
  scheduled: 'neutral',
  in_review: 'warn',
  live: 'good',
  failed: 'bad',
  cancelled: 'neutral',
}
const SOURCES: Record<string, string> = { pipeline: 'Jam', human: 'You', agent: 'Agent' }

export const contentRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/p/$projectId/content/$contentId',
  component: ContentPage,
})

function ContentPage() {
  const { projectId, contentId } = contentRoute.useParams()
  const item = useQuery({
    queryKey: ['content', contentId],
    queryFn: () => api<ContentItem>(`/v1/content/${contentId}`),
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
      {item.isPending && <Loading />}
      {item.error && <Problem error={item.error} />}
      {item.data && (
        // Remount on a new current revision so the fields load the saved text.
        <Editor key={item.data.currentRevision.id} item={item.data} />
      )}
    </div>
  )
}

function Editor({ item }: { item: ContentItem }) {
  const { projectId } = contentRoute.useParams()
  const contentId = item.content.id
  const client = useQueryClient()
  const [base, setBase] = useState<Revision>(item.currentRevision)
  const [article, setArticle] = useState<Article>(item.currentRevision.article)
  // Undo and redo hold whole bodies: articles are small, and it keeps the toolbar edits simple.
  const [undo, setUndo] = useState<string[]>([])
  const [redo, setRedo] = useState<string[]>([])
  const area = useRef<HTMLTextAreaElement>(null)
  const dirty = JSON.stringify(article) !== JSON.stringify(base.article)
  const isCurrent = base.id === item.currentRevision.id
  const discarded = item.content.state === 'discarded'

  const setBody = (bodyMarkdown: string) => {
    setUndo((u) => [...u.slice(-99), article.bodyMarkdown])
    setRedo([])
    setArticle((a) => ({ ...a, bodyMarkdown }))
  }
  const format = (f: Format) => {
    const el = area.current
    if (!el) return
    const edit = applyFormat(article.bodyMarkdown, el.selectionStart, el.selectionEnd, f)
    setBody(edit.text)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(edit.start, edit.end)
    })
  }
  const step = (
    from: string[],
    setTo: React.Dispatch<React.SetStateAction<string[]>>,
    setFrom: React.Dispatch<React.SetStateAction<string[]>>,
  ) => {
    const last = from.at(-1)
    if (last === undefined) return
    setFrom(from.slice(0, -1))
    setTo((s) => [...s, article.bodyMarkdown])
    setArticle((a) => ({ ...a, bodyMarkdown: last }))
  }

  const save = useMutation({
    mutationFn: () =>
      api<AddedRevision>(`/v1/content/${contentId}/revisions`, {
        method: 'POST',
        body: JSON.stringify({ article, basisRevisionId: base.id, bundleId: null }),
      }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ['content', contentId] })
      client.invalidateQueries({ queryKey: ['revisions', contentId] })
    },
  })
  const open = useMutation({
    mutationFn: (id: string) => api<Revision>(`/v1/content/${contentId}/revisions/${id}`),
    onSuccess: (r) => {
      setBase(r)
      setArticle(r.article)
      setUndo([])
      setRedo([])
    },
  })
  const meta = article.metaDescription.length

  return (
    <>
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="min-w-0">
          <h1 className="text-balance">{article.title || 'Untitled'}</h1>
          <p className="mt-1 text-sm text-muted">
            {discarded ? 'Discarded' : dirty ? 'Unsaved changes' : 'Saved'}
            {!isCurrent && ' · viewing an older revision'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={!dirty || discarded || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : isCurrent ? 'Save' : 'Restore as new revision'}
          </Button>
          <a
            href={`/v1/content/${contentId}/markdown?revisionId=${base.id}`}
            download={`${base.article.slug || 'article'}.md`}
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-sm font-medium hover:bg-surface"
          >
            <Icon name="download" />
            Export Markdown
          </a>
          <MakePr contentId={contentId} projectId={projectId} blocked={dirty || discarded} />
        </div>
      </header>
      {save.error && <Problem error={save.error} />}
      {open.error && <Problem error={open.error} />}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-3">
          <label htmlFor="title" className="flex flex-col gap-1 text-sm">
            <span className="label-mono">Title</span>
            <Input
              id="title"
              value={article.title}
              onChange={(e) => setArticle({ ...article, title: e.target.value })}
            />
          </label>
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <div
              role="toolbar"
              aria-label="Formatting"
              className="flex flex-wrap gap-0.5 border-b border-border p-1"
            >
              <ToolButton
                label="Undo"
                disabled={!undo.length}
                onClick={() => step(undo, setRedo, setUndo)}
              >
                ↶
              </ToolButton>
              <ToolButton
                label="Redo"
                disabled={!redo.length}
                onClick={() => step(redo, setUndo, setRedo)}
              >
                ↷
              </ToolButton>
              <span aria-hidden="true" className="mx-1 w-px self-stretch bg-border" />
              {(Object.keys(FORMATS) as Format[]).map((f) => (
                <ToolButton key={f} label={FORMATS[f].label} onClick={() => format(f)}>
                  {FORMATS[f].short}
                </ToolButton>
              ))}
            </div>
            <textarea
              ref={area}
              aria-label="Article body in Markdown"
              value={article.bodyMarkdown}
              onChange={(e) => setBody(e.target.value)}
              spellCheck
              className="block min-h-[28rem] w-full resize-y bg-transparent p-4 font-mono text-sm leading-6 outline-none"
            />
          </div>
        </div>

        <aside className="flex min-w-0 flex-col gap-4">
          <Card title="Page">
            <div className="flex flex-col gap-3 text-sm">
              <label htmlFor="slug" className="flex flex-col gap-1">
                <span className="label-mono">Slug</span>
                <Input
                  id="slug"
                  value={article.slug}
                  onChange={(e) => setArticle({ ...article, slug: e.target.value })}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="flex justify-between">
                  <span className="label-mono">Meta description</span>
                  <span className={meta > 160 ? 'text-danger' : 'text-muted'}>{meta}/160</span>
                </span>
                <textarea
                  rows={4}
                  value={article.metaDescription}
                  onChange={(e) => setArticle({ ...article, metaDescription: e.target.value })}
                  className="rounded-md border border-border bg-background px-2.5 py-1.5 outline-none focus:border-primary"
                />
              </label>
            </div>
          </Card>
          <RevisionList
            contentId={contentId}
            current={item.currentRevision.id}
            open={base.id}
            onOpen={(id) => open.mutate(id)}
          />
          <DeliveryList contentId={contentId} />
        </aside>
      </div>
    </>
  )
}

function ToolButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string
  disabled?: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="h-7 min-w-7 rounded-md px-1.5 font-mono text-xs text-muted hover:bg-primary-soft hover:text-foreground disabled:opacity-40"
    >
      {children}
    </button>
  )
}

function RevisionList({
  contentId,
  current,
  open,
  onOpen,
}: {
  contentId: string
  current: string
  open: string
  onOpen: (id: string) => void
}) {
  const list = useQuery({
    queryKey: ['revisions', contentId],
    queryFn: () => api<Revisions>(`/v1/content/${contentId}/revisions`),
  })
  return (
    <Card title="Revisions">
      {list.isPending && <Loading />}
      {list.error && <Problem error={list.error} />}
      <ol className="flex flex-col gap-1 text-sm">
        {list.data?.revisions.map((r) => (
          <li key={r.id}>
            <button
              type="button"
              aria-current={r.id === open}
              onClick={() => onOpen(r.id)}
              className="w-full rounded-md px-2 py-1 text-left hover:bg-primary-soft aria-[current=true]:bg-primary-soft"
            >
              <span className="font-medium">
                {r.title} · {SOURCES[r.source] ?? r.source}
                {r.id === current && ' · current'}
              </span>
              <span className="block text-xs text-muted">{ago(r.createdAt)}</span>
            </button>
          </li>
        ))}
      </ol>
    </Card>
  )
}

function useDeliveries(contentId: string) {
  return useQuery({
    queryKey: ['deliveries', contentId],
    queryFn: () => api<Deliveries>(`/v1/content/${contentId}/deliveries`),
    // A PR opens within seconds of a delivery being due; follow it until it settles.
    refetchInterval: (q) =>
      q.state.data?.deliveries.some((d) => d.state === 'scheduled') ? 5_000 : false,
  })
}

function DeliveryList({ contentId }: { contentId: string }) {
  const list = useDeliveries(contentId)
  return (
    <Card title="Deliveries">
      {list.isPending && <Loading />}
      {list.error && <Problem error={list.error} />}
      {list.data?.deliveries.length === 0 && (
        <p className="text-sm text-muted">Not delivered yet.</p>
      )}
      <ul className="flex flex-col gap-2 text-sm">
        {list.data?.deliveries.map((d) => (
          <li key={d.id}>
            <Pill tone={DELIVERY_TONES[d.state]}>{DELIVERY_LABELS[d.state] ?? d.state}</Pill>{' '}
            <span className="text-xs text-muted">{ago(d.attemptedAt ?? d.deliverAt)}</span>
            {(d.prUrl ?? d.itemUrl) && (
              <a href={d.prUrl ?? d.itemUrl ?? ''} className="block break-all text-xs underline">
                {(d.prUrl ?? d.itemUrl ?? '').replace(/^https:\/\/github\.com\//, '')}
              </a>
            )}
            {d.failureMessage && <p className="text-xs text-danger">{d.failureMessage}</p>}
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** Make PR publishes the current revision now to the project's connected GitHub destination. */
function MakePr({
  contentId,
  projectId,
  blocked,
}: {
  contentId: string
  projectId: string
  blocked: boolean
}) {
  const client = useQueryClient()
  const destinations = useQuery({
    queryKey: ['destinations'],
    queryFn: () => api<Destinations>('/v1/destinations'),
  })
  const github = destinations.data?.destinations.find((d) => d.connection?.status === 'ok')
  const publish = useMutation({
    mutationFn: () =>
      api(`/v1/content/${contentId}/destinations/${github?.id}`, {
        method: 'PUT',
        body: '{"when":"now"}',
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['deliveries', contentId] }),
  })
  if (destinations.data && !github)
    return (
      <Link
        to="/p/$projectId/delivery"
        params={{ projectId }}
        className="inline-flex h-8 items-center rounded-md border border-border px-3 text-sm text-muted hover:bg-surface"
      >
        GitHub not connected: connect it to make a PR
      </Link>
    )
  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        variant="outline"
        disabled={!github || blocked || publish.isPending}
        title={blocked ? 'Save your changes first' : undefined}
        onClick={() => publish.mutate()}
      >
        {publish.isPending ? 'Opening…' : 'Make PR'}
      </Button>
      {publish.isSuccess && (
        <p role="status" className="text-xs">
          PR queued to {github?.displayName}.
        </p>
      )}
      {publish.error && <Problem error={publish.error} />}
    </div>
  )
}
