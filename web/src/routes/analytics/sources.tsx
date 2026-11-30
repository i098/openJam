// The Sources and Pages tabs: domains answers cite, and the pages of the own site they cite.

import { keepPreviousData, type UseQueryResult, useQuery } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { BrandMark } from '@/components/competitor-editor'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, Loading, Pill, Problem, TableBox, Td, th } from '@/components/ui/kit'
import { api } from '@/lib/api'
import type { components } from '@/lib/api-types'
import { cn } from '@/lib/cn'
import type { AnalyticsOverview } from '@/lib/views'
import { FilterBar, num, providerNames, type Range, Section } from '@/routes/analytics/overview'

type MetricRows = components['schemas']['MetricRows']
type MetricRow = components['schemas']['MetricRow']

const ROWS_SHOWN = 10
const CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'own', label: 'Own' },
  { id: 'competitor', label: 'Competitor' },
  { id: 'other', label: 'Third party' },
] as const
type Category = (typeof CATEGORIES)[number]['id']

type TabProps = {
  data: AnalyticsOverview | undefined
  projectId: string
  range: Range
  provider: string | undefined
  segment: string | undefined
}

function useMetric(metric: 'sources' | 'pages', p: TabProps) {
  return useQuery({
    queryKey: ['metric', metric, p.projectId, p.range, p.provider, p.segment],
    queryFn: () => {
      const query = new URLSearchParams({
        metric,
        projectId: p.projectId,
        rangeDays: String(p.range),
      })
      if (p.provider) query.set('platform', p.provider)
      if (p.segment) query.set('topic', p.segment)
      return api<MetricRows>(`/v1/analytics/metrics?${query}`)
    },
    placeholderData: keepPreviousData,
  })
}

/** The shared frame: filter menus, loading and error states, a dim while refetching. */
function Frame({
  p,
  query,
  children,
}: {
  p: TabProps
  query: UseQueryResult<MetricRows>
  children: (rows: MetricRow[]) => ReactNode
}) {
  return (
    <div
      className={cn('flex flex-col gap-6', query.isPlaceholderData && 'opacity-60')}
      aria-busy={query.isPlaceholderData}
    >
      <FilterBar
        range={p.range}
        provider={p.provider}
        segment={p.segment}
        providers={p.data?.providers ?? []}
        segments={p.data?.overview.topicRankings.map((t) => t.topic) ?? []}
      />
      {query.isPending && <Loading />}
      {query.error && <Problem error={query.error} />}
      {query.data && children(query.data.rows)}
    </div>
  )
}

/** Search box, row cap with Expand, and the "Showing" count under a table. */
function useRows<T>(rows: T[], text: (row: T) => string) {
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState(false)
  const matching = rows.filter((r) => text(r).toLowerCase().includes(search.toLowerCase()))
  const shown = expanded ? matching : matching.slice(0, ROWS_SHOWN)
  const footer = (noun: string) => (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
      {matching.length > ROWS_SHOWN ? (
        <Button
          size="sm"
          variant="outline"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Collapse' : 'Expand'}
        </Button>
      ) : (
        <span />
      )}
      <span className="text-muted">
        Showing {shown.length} of {matching.length.toLocaleString()} {noun}
      </span>
    </div>
  )
  const searchBox = (label: string) => (
    <Input
      type="search"
      aria-label={label}
      placeholder={label}
      className="w-56"
      value={search}
      onChange={(e) => setSearch(e.target.value)}
    />
  )
  return { matching, shown, footer, searchBox }
}

function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly { id: T; label: string }[]
  value: T
  onChange: (id: T) => void
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a button group, not a form fieldset
    <div
      role="group"
      aria-label={label}
      className="flex rounded-md border border-border bg-surface p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className="whitespace-nowrap rounded px-2 py-0.5 text-muted hover:text-foreground aria-pressed:bg-card aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-sm"
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

const CATEGORY_LABEL = { own: 'Own', competitor: 'Competitor', other: 'Third party' } as const

/** Citations now against the window before: up, down, flat or new. */
function Trend({ now, before }: { now: number; before: number }) {
  if (before === 0) return <span className="text-success">New</span>
  const change = Math.round(((now - before) / before) * 100)
  if (change === 0) return <span className="text-muted">–</span>
  return (
    <span className={cn('whitespace-nowrap', change > 0 ? 'text-success' : 'text-danger')}>
      {change > 0 ? '▲' : '▼'} {Math.abs(change)}%
    </span>
  )
}

export function SourcesTab(p: TabProps) {
  const query = useMetric('sources', p)
  return (
    <Frame p={p} query={query}>
      {(rows) => <SourcesTable rows={rows} />}
    </Frame>
  )
}

function SourcesTable({ rows }: { rows: MetricRow[] }) {
  const [category, setCategory] = useState<Category>('all')
  const inCategory = rows.filter((r) => category === 'all' || r.category === category)
  const { shown, footer, searchBox } = useRows(inCategory, (r) => r.domain ?? '')
  const total = rows.reduce((sum, r) => sum + (r.citations ?? 0), 0)

  return (
    <Section
      title="Top citation domains"
      description="The sources AI engines cite when they answer your prompts."
      action={
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label="Source type"
            options={CATEGORIES}
            value={category}
            onChange={setCategory}
          />
          {searchBox('Search domains')}
        </div>
      }
    >
      <Card>
        {rows.length === 0 ? (
          <p>No cited sources in this window yet. Run a scan to fill this tab.</p>
        ) : (
          <>
            <TableBox>
              <thead>
                <tr>
                  <th className={th}>Rank</th>
                  <th className={th}>Domain</th>
                  <th className={th}>Category</th>
                  <th className={cn(th, 'text-right')}>Share</th>
                  <th className={cn(th, 'text-right')}>Trend</th>
                  <th className={cn(th, 'text-right')}>Citations</th>
                  <th className={cn(th, 'text-right')}>Answers</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => {
                  const cat = (row.category ?? 'other') as keyof typeof CATEGORY_LABEL
                  return (
                    <tr key={row.domain} className={cat === 'own' ? 'bg-primary-soft' : ''}>
                      <Td className="pl-2 tabular-nums">{rows.indexOf(row) + 1}.</Td>
                      <Td>
                        <span className="flex items-center gap-2 font-medium">
                          <BrandMark name={row.domain ?? ''} owned={cat === 'own'} />
                          {row.domain}
                        </span>
                      </Td>
                      <Td label="Category">
                        <Pill>{CATEGORY_LABEL[cat]}</Pill>
                      </Td>
                      <Td label="Share" className="text-right tabular-nums">
                        {num(total ? ((row.citations ?? 0) / total) * 100 : null, 1, '%')}
                      </Td>
                      <Td label="Trend" className="text-right tabular-nums">
                        <Trend now={row.citations ?? 0} before={row.previousCitations ?? 0} />
                      </Td>
                      <Td label="Citations" className="text-right tabular-nums">
                        {(row.citations ?? 0).toLocaleString()}
                      </Td>
                      <Td label="Answers" className="text-right tabular-nums">
                        {(row.answers ?? 0).toLocaleString()}
                      </Td>
                    </tr>
                  )
                })}
              </tbody>
            </TableBox>
            {footer('domains')}
          </>
        )}
      </Card>
    </Section>
  )
}

export function PagesTab(p: TabProps) {
  const query = useMetric('pages', p)
  return (
    <Frame p={p} query={query}>
      {(rows) => <PagesTable rows={rows} data={p.data} />}
    </Frame>
  )
}

const path = (url: string) => {
  try {
    const u = new URL(url)
    return `${u.pathname}${u.search}`
  } catch {
    return url
  }
}

function PagesTable({ rows, data }: { rows: MetricRow[]; data: AnalyticsOverview | undefined }) {
  const { shown, footer, searchBox } = useRows(rows, (r) => r.url ?? '')
  const names = providerNames(data?.providers ?? [])
  const engines = Object.keys(names)
  const domain = data?.project.siteDomain ?? 'your site'

  return (
    <Section
      title="Pages"
      description={`Pages on ${domain} that AI answers cite, with citations per engine and the prompts that led to them.`}
      action={searchBox('Search pages')}
    >
      <Card>
        {rows.length === 0 ? (
          <p>No answer cited a page on {domain} in this window yet.</p>
        ) : (
          <>
            <TableBox>
              <thead>
                <tr>
                  <th className={th}>Page</th>
                  <th className={cn(th, 'text-right')}>Citations</th>
                  <th className={cn(th, 'text-right')}>Answers</th>
                  <th className={cn(th, 'text-right')}>Prompts</th>
                  {engines.map((id) => (
                    <th key={id} className={cn(th, 'text-right')}>
                      {names[id]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => {
                  const url = row.url ?? ''
                  return (
                    <tr key={url}>
                      <Td>
                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          title={url}
                          className="font-medium hover:underline max-sm:break-all"
                        >
                          {path(url)}
                        </a>
                      </Td>
                      <Td label="Citations" className="text-right tabular-nums">
                        {row.citations ?? 0}
                      </Td>
                      <Td label="Answers" className="text-right tabular-nums">
                        {row.answers ?? 0}
                      </Td>
                      <Td label="Prompts" className="text-right tabular-nums">
                        {row.promptCount ?? 0}
                      </Td>
                      {engines.map((id) => (
                        <Td key={id} label={names[id]} className="text-right tabular-nums">
                          {row.platformCitations?.[id] ?? <span className="text-muted">–</span>}
                        </Td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </TableBox>
            {footer('pages')}
          </>
        )}
      </Card>
    </Section>
  )
}
