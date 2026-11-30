// Workspace settings pages: Integrations and Usage.

import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Card, Loading, Pill, Problem, TableBox, Td, th } from '@/components/ui/kit'
import { api, type Me } from '@/lib/api'
import type { components } from '@/lib/api-types'

type Destinations = components['schemas']['Destinations']
type WebhookList = components['schemas']['WebhookList']
type Usage = components['schemas']['Usage']

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`

export function IntegrationsPage({ me }: { me: Me }) {
  const destinations = useQuery({
    queryKey: ['destinations'],
    queryFn: () => api<Destinations>('/v1/destinations'),
    enabled: !!me.project,
  })
  const webhooks = useQuery({
    queryKey: ['webhooks'],
    queryFn: () => api<WebhookList>('/v1/webhooks'),
  })
  const github = destinations.data?.destinations.find((d) => d.platform === 'github')
  const mcp = `${location.origin}/mcp`

  return (
    <div className="flex flex-col gap-4">
      <Card
        title="GitHub"
        action={
          me.project && (
            <Link
              to="/p/$projectId/delivery"
              params={{ projectId: me.project.id }}
              className="font-medium text-primary hover:underline"
            >
              {github ? 'Manage' : 'Connect'}
            </Link>
          )
        }
      >
        <p className="text-muted">Open pull requests with new and edited pages on your site.</p>
        {destinations.error && <Problem error={destinations.error} />}
        <p className="mt-2">
          {github ? (
            <Pill tone={github.connection ? 'good' : 'warn'}>
              {github.connection ? github.displayName : 'Not connected'}
            </Pill>
          ) : (
            destinations.data && <Pill>Not set up</Pill>
          )}
        </p>
      </Card>
      <Card title="Webhooks">
        <p className="text-muted">Send events to your own endpoints.</p>
        {webhooks.isPending && <Loading />}
        {webhooks.error && <Problem error={webhooks.error} />}
        {webhooks.data && (
          <p className="mt-2">
            {webhooks.data.webhooks.filter((w) => w.enabled).length} of{' '}
            {webhooks.data.webhooks.length} webhooks on. Set them up in Notifications.
          </p>
        )}
      </Card>
      <Card title="MCP server">
        <p className="text-muted">
          Connect an agent over Streamable HTTP. Sign in with OAuth, or send an API key from
          Developer as a Bearer token.
        </p>
        <code className="mt-2 block truncate rounded-md border border-border bg-surface px-2 py-1.5 font-mono">
          {mcp}
        </code>
      </Card>
    </div>
  )
}

export function UsagePage() {
  const usage = useQuery({ queryKey: ['usage'], queryFn: () => api<Usage>('/v1/usage') })
  if (usage.isPending) return <Loading />
  if (usage.error) return <Problem error={usage.error} />
  const u = usage.data
  const stats = [
    ['Spent this month', dollars(u.cost_cents_month)],
    ['Spent today', dollars(u.cost_cents_today)],
    [
      'Scans today',
      u.scan_cap_per_day == null
        ? String(u.scans_today)
        : `${u.scans_today} of ${u.scan_cap_per_day}`,
    ],
  ]
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {stats.map(([label, value]) => (
          <Card key={label}>
            <p className="label-mono">{label}</p>
            <p className="mt-1 text-2xl font-medium tabular-nums">{value}</p>
          </Card>
        ))}
      </div>
      <Card title="Usage log">
        {u.entries.length === 0 ? (
          <p className="text-muted">Nothing has used credits yet.</p>
        ) : (
          <TableBox>
            <thead>
              <tr>
                <th className={th}>Date</th>
                <th className={th}>Category</th>
                <th className={th}>Engine</th>
                <th className={th}>Amount</th>
              </tr>
            </thead>
            <tbody>
              {u.entries.map((e, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: ledger rows have no id in the contract
                <tr key={i}>
                  <Td>{new Date(e.at).toLocaleString()}</Td>
                  <Td label="Category" className="capitalize">
                    {e.kind}
                  </Td>
                  <Td label="Engine">{[e.provider, e.model].filter(Boolean).join(' · ') || '—'}</Td>
                  <Td label="Amount" className="tabular-nums">
                    {dollars(e.cost_cents)}
                  </Td>
                </tr>
              ))}
            </tbody>
          </TableBox>
        )}
      </Card>
    </div>
  )
}
