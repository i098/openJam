// The content editor (Markdown with a toolbar, the article fields, revisions, export and Make PR)
// and the delivery settings it publishes through.

import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { createRoute, Link } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Input } from '@/components/ui/input'
import { Card, Loading, Pill, Problem, TableBox, Td, th } from '@/components/ui/kit'
import { api } from '@/lib/api'
import type { components } from '@/lib/api-types'
import { applyFormat, FORMATS, type Format } from '@/lib/markdown'
import { ago, DELIVERY_LABELS, DELIVERY_TONES } from '@/lib/views'
import { shellRoute } from '@/routes/shell'

type ContentItem = components['schemas']['ContentItem']
type Revision = components['schemas']['Revision']
type Revisions = components['schemas']['Revisions']
type Article = components['schemas']['Article']
type Destinations = components['schemas']['Destinations']
type Deliveries = components['schemas']['Deliveries']
type AddedRevision = components['schemas']['AddedRevision']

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

// Delivery settings: the GitHub destination articles go to, the auto-publish policy, and every delivery.

type Destination = components['schemas']['Destination']
type ContentList = components['schemas']['ContentList']
type GithubDestination = components['schemas']['GithubDestination']

export const deliveryRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/p/$projectId/delivery',
  component: DeliveryPage,
})

function DeliveryPage() {
  const client = useQueryClient()
  const list = useQuery({
    queryKey: ['destinations'],
    queryFn: () => api<Destinations>('/v1/destinations'),
  })
  const add = useMutation({
    mutationFn: () => api('/v1/destinations', { method: 'POST', body: '{"platform":"github"}' }),
    onSettled: () => client.invalidateQueries({ queryKey: ['destinations'] }),
  })
  const destinations = list.data?.destinations ?? []
  return (
    <div className="flex flex-col gap-5">
      <div>
        <h1>Delivery</h1>
        <p className="mt-1 text-sm text-muted">
          Choose where articles go. Make PR opens a pull request on the repository below; nothing
          goes live until you merge it.
        </p>
      </div>
      {list.isPending && <Loading />}
      {list.error && <Problem error={list.error} />}
      {list.data && destinations.length === 0 && (
        <Card title="GitHub">
          <p className="mb-3 text-sm text-muted">
            Not connected. Add a GitHub destination to open pull requests with your articles.
          </p>
          <Button disabled={add.isPending} onClick={() => add.mutate()}>
            {add.isPending ? 'Adding…' : 'Add GitHub destination'}
          </Button>
          {add.error && <Problem error={add.error} />}
        </Card>
      )}
      {destinations.map((d) => (
        <DestinationCard key={d.id} destination={d} />
      ))}
      <DeliveryTable />
    </div>
  )
}

function DestinationCard({ destination: d }: { destination: Destination }) {
  const client = useQueryClient()
  const refresh = () => client.invalidateQueries({ queryKey: ['destinations'] })
  const connect = useMutation({
    mutationFn: (form: FormData) => {
      const [owner = '', name = ''] = String(form.get('repository')).trim().split('/')
      return api<GithubDestination>(`/v1/destinations/${d.id}/github`, {
        method: 'PUT',
        body: JSON.stringify({
          owner,
          name,
          baseBranch: form.get('branch'),
          contentRoot: form.get('folder'),
          publicRoutePattern: form.get('route'),
        }),
      })
    },
    onSettled: refresh,
  })
  const policy = useMutation({
    mutationFn: (body: { autoPublish?: boolean; cadence?: string }) =>
      api(`/v1/destinations/${d.id}`, { method: 'PATCH', body: JSON.stringify(body) }),
    onSettled: refresh,
  })
  const remove = useMutation({
    mutationFn: () => api(`/v1/destinations/${d.id}`, { method: 'DELETE' }),
    onSettled: refresh,
  })
  const ok = d.connection?.status === 'ok'
  // The list returns the repository as the display name only; the other fields start from defaults.
  const repo = d.displayName.includes('/') ? d.displayName : ''
  const saved = connect.data
  return (
    <Card
      title="GitHub"
      action={
        <span className="flex items-center gap-2">
          <Pill tone={ok ? 'good' : d.connection ? 'bad' : 'neutral'}>
            {ok ? `Connected to ${d.displayName}` : d.connection ? 'Problem' : 'Not connected'}
          </Pill>
          <Button
            size="sm"
            variant="ghost"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Remove
          </Button>
        </span>
      }
    >
      {d.connection?.message && <p className="mb-3 text-sm text-danger">{d.connection.message}</p>}
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault()
          connect.mutate(new FormData(e.currentTarget))
        }}
      >
        <Field label="Repository (owner/name)">
          <Input
            id="repository"
            name="repository"
            required
            defaultValue={repo}
            placeholder="acme/website"
          />
        </Field>
        <Field label="Branch">
          <Input id="branch" name="branch" required defaultValue={saved?.baseBranch ?? 'main'} />
        </Field>
        <Field label="Folder">
          <Input id="folder" name="folder" defaultValue={saved?.contentRoot ?? 'content/blog'} />
        </Field>
        <Field label="Public route pattern">
          <Input
            id="route"
            name="route"
            required
            defaultValue={saved?.publicRoutePattern ?? '/blog/{slug}'}
          />
        </Field>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <Button disabled={connect.isPending}>
            {connect.isPending ? 'Checking the repository…' : ok ? 'Update' : 'Connect'}
          </Button>
          {saved && (
            <p role="status" className="text-sm">
              Connected to {saved.repository}. Articles go to {saved.contentRoot || 'the root'} as .
              {saved.fileExtension} files.
            </p>
          )}
        </div>
        {connect.error && (
          <div className="sm:col-span-2">
            <Problem error={connect.error} />
          </div>
        )}
      </form>

      <fieldset className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-border pt-4 text-sm">
        <legend className="sr-only">Publishing policy</legend>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={d.autoPublish}
            disabled={policy.isPending || !d.reviewSurface}
            onChange={(e) => policy.mutate({ autoPublish: e.target.checked })}
          />
          Auto-publish new drafts
        </label>
        <label className="flex items-center gap-2">
          Cadence
          <select
            value={d.cadence}
            disabled={policy.isPending}
            onChange={(e) => policy.mutate({ cadence: e.target.value })}
            className="h-8 rounded-md border border-input bg-card px-2"
          >
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select>
        </label>
        {policy.error && <Problem error={policy.error} />}
      </fieldset>
    </Card>
  )
}

function Field({
  label,
  children,
}: {
  label: string
  children: React.ReactElement<{ name: string }>
}) {
  return (
    <label htmlFor={children.props.name} className="flex flex-col gap-1 text-sm">
      <span className="label-mono">{label}</span>
      {children}
    </label>
  )
}

function DeliveryTable() {
  const { projectId } = deliveryRoute.useParams()
  const content = useQuery({
    queryKey: ['content-list'],
    queryFn: () => api<ContentList>('/v1/content?limit=100'),
  })
  const items = content.data?.content ?? []
  // shortcut: one deliveries request per article (at most 100); add a workspace deliveries list if this grows.
  const deliveries = useQueries({
    queries: items.map((c) => ({
      queryKey: ['deliveries', c.id],
      queryFn: () => api<Deliveries>(`/v1/content/${c.id}/deliveries`),
    })),
  })
  const rows = items.flatMap((c, i) =>
    (deliveries[i]?.data?.deliveries ?? []).map((d) => ({ c, d })),
  )
  const loading = content.isPending || deliveries.some((q) => q.isPending)
  return (
    <Card title="Deliveries">
      {loading && <Loading />}
      {content.error && <Problem error={content.error} />}
      {!loading && rows.length === 0 && (
        <p className="text-sm text-muted">No deliveries yet. Open an article and choose Make PR.</p>
      )}
      {rows.length > 0 && (
        <TableBox>
          <thead>
            <tr>
              <th className={th}>Article</th>
              <th className={th}>State</th>
              <th className={th}>When</th>
              <th className={th}>Pull request</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ c, d }) => (
              <tr key={d.id}>
                <Td className="max-sm:block">
                  <Link
                    to="/p/$projectId/content/$contentId"
                    params={{ projectId, contentId: c.id }}
                    className="font-medium hover:underline"
                  >
                    {c.currentRevision.title}
                  </Link>
                  {d.automatic && <span className="text-xs text-muted"> · auto</span>}
                </Td>
                <Td label="State">
                  <Pill tone={DELIVERY_TONES[d.state]}>{DELIVERY_LABELS[d.state] ?? d.state}</Pill>
                </Td>
                <Td label="When" className="text-muted">
                  {ago(d.attemptedAt ?? d.deliverAt)}
                </Td>
                <Td label="Pull request">
                  {d.prUrl ? (
                    <a href={d.prUrl} className="break-all underline">
                      {d.prUrl.replace(/^https:\/\/github\.com\//, '')}
                    </a>
                  ) : (
                    <span className="text-muted">{d.failureMessage ?? 'None yet'}</span>
                  )}
                </Td>
              </tr>
            ))}
          </tbody>
        </TableBox>
      )}
    </Card>
  )
}
