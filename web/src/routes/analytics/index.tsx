// The analytics area: one header, a tab row, and a body per tab.

import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { createRoute, Link, useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Loading, Problem, ScanStatus, useScan } from '@/components/ui/kit'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import type { AnalyticsOverview } from '@/lib/views'
import { ago } from '@/lib/views'
import { AnswersTab } from '@/routes/analytics/answers'
import { CompetitorsTab } from '@/routes/analytics/competitors'
import { Overview, RANGES, type Range } from '@/routes/analytics/overview'
import { PromptsTab } from '@/routes/analytics/prompts'
import { PagesTab, SourcesTab } from '@/routes/analytics/sources'
import { shellRoute } from '@/routes/shell'

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'prompts', label: 'Prompts' },
  { id: 'competitors', label: 'Competitors' },
  { id: 'answers', label: 'Answers' },
  { id: 'sources', label: 'Sources' },
  { id: 'pages', label: 'Pages' },
  { id: 'accuracy', label: 'Accuracy' },
] as const
type Tab = (typeof TABS)[number]['id']

type AnalyticsSearch = {
  tab?: Tab
  range?: Range
  provider?: string
  segment?: string
  edit?: true
  prompt?: string
  brand?: string
  sentiment?: string
}

const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined)

export const analyticsRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/p/$projectId',
  validateSearch: (s: Record<string, unknown>): AnalyticsSearch => ({
    tab: TABS.find((t) => t.id === s.tab)?.id,
    range: RANGES.find((r) => r === Number(s.range)),
    provider: text(s.provider),
    segment: text(s.segment),
    edit: s.tab === 'prompts' && (s.edit === true || s.edit === 'true') ? true : undefined,
    prompt: text(s.prompt),
    brand: text(s.brand),
    sentiment: text(s.sentiment),
  }),
  component: Analytics,
})

function Analytics() {
  const { projectId } = analyticsRoute.useParams()
  const search = analyticsRoute.useSearch()
  const { tab = 'overview', range = 30, provider, segment, edit } = search
  const overview = useQuery({
    queryKey: ['overview', projectId, range, provider, segment],
    queryFn: () => {
      const query = new URLSearchParams({ projectId, rangeDays: String(range) })
      if (provider) query.set('platform', provider)
      if (segment) query.set('topic', segment)
      return api<AnalyticsOverview>(`/v1/analytics/overview?${query}`)
    },
    placeholderData: keepPreviousData,
  })
  const navigate = useNavigate()
  const scan = useScan(() => overview.refetch())
  const data = overview.data

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-[11px] font-medium uppercase text-primary-foreground"
          >
            {data?.project.brandName.slice(0, 1)}
          </span>
          <h1 className="truncate">{data?.project.brandName ?? 'Analytics'}</h1>
          {data && <span className="truncate text-muted">{data.project.siteDomain}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-muted">
          {overview.dataUpdatedAt > 0 && <span>Updated {ago(overview.dataUpdatedAt)}</span>}
          {data?.lastScanAt && <span>Last scan {ago(data.lastScanAt)}</span>}
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5 text-foreground"
            disabled={overview.isFetching}
            onClick={() => overview.refetch()}
          >
            <Icon
              name="refresh"
              className={cn('size-3.5', overview.isFetching && 'animate-spin')}
            />
            Refresh
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="text-foreground"
            disabled={scan.isPending}
            onClick={() => scan.mutate()}
          >
            {scan.isPending ? 'Starting…' : 'Rerun scan'}
          </Button>
          <Link
            to="."
            search={(prev) => ({ ...prev, settings: true, page: 'account' })}
            className="inline-flex h-7 items-center rounded-md border border-border bg-card px-2 font-medium text-foreground hover:bg-primary-soft"
          >
            Settings
          </Link>
        </div>
      </div>
      <ScanStatus scan={scan} />

      <div
        role="tablist"
        aria-label="Analytics"
        className="-mt-1 flex gap-1 overflow-x-auto border-b border-border"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() =>
              navigate({
                to: '.',
                search: (prev) => ({
                  ...prev,
                  tab: t.id === 'overview' ? undefined : t.id,
                  edit: undefined,
                }),
              })
            }
            className="-mb-px whitespace-nowrap border-b-2 border-transparent px-2.5 py-2 text-muted hover:text-foreground aria-selected:border-primary aria-selected:font-medium aria-selected:text-foreground"
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'prompts' ? (
        <PromptsTab
          projectId={projectId}
          range={range}
          provider={provider}
          segment={segment}
          editing={!!edit}
          providers={data?.providers ?? []}
        />
      ) : tab === 'sources' ? (
        <SourcesTab
          data={data}
          projectId={projectId}
          range={range}
          provider={provider}
          segment={segment}
        />
      ) : tab === 'pages' ? (
        <PagesTab
          data={data}
          projectId={projectId}
          range={range}
          provider={provider}
          segment={segment}
        />
      ) : tab === 'answers' ? (
        <AnswersTab
          data={data}
          projectId={projectId}
          filters={{
            range,
            provider,
            prompt: search.prompt,
            brand: search.brand,
            sentiment: search.sentiment,
          }}
        />
      ) : tab === 'overview' || tab === 'competitors' ? (
        <>
          {overview.isPending && <Loading />}
          {overview.error && <Problem error={overview.error} />}
          {data &&
            (tab === 'overview' ? (
              <Overview
                data={data}
                projectId={projectId}
                range={range}
                provider={provider}
                segment={segment}
                stale={overview.isPlaceholderData}
              />
            ) : (
              <CompetitorsTab
                data={data}
                projectId={projectId}
                range={range}
                provider={provider}
                segment={segment}
                stale={overview.isPlaceholderData}
              />
            ))}
        </>
      ) : (
        <ComingSoon label={TABS.find((t) => t.id === tab)?.label ?? ''} />
      )}
    </div>
  )
}

function ComingSoon({ label }: { label: string }) {
  return (
    <section className="rounded-lg border border-dashed border-border px-6 py-12 text-center">
      <h2>{label} is coming soon</h2>
      <p className="mx-auto mt-1 max-w-prose text-muted">
        This tab is not built yet. The Overview tab already shows the numbers that this tab will
        break down.
      </p>
    </section>
  )
}
