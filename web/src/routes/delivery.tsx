// Delivery settings: the GitHub destination articles go to, the auto-publish policy, and every delivery.

import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { createRoute, Link } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, Loading, Pill, Problem, TableBox, Td, th } from '@/components/ui/kit'
import { api } from '@/lib/api'
import type { components } from '@/lib/api-types'
import { ago } from '@/routes/analytics/overview'
import { DELIVERY_LABELS, DELIVERY_TONES } from '@/routes/content'
import { shellRoute } from '@/routes/shell'

type Destination = components['schemas']['Destination']
type Destinations = components['schemas']['Destinations']
type ContentList = components['schemas']['ContentList']
type Deliveries = components['schemas']['Deliveries']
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
