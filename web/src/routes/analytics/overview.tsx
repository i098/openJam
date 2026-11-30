// The Overview tab: KPI strip, visibility chart with leaderboard, topics and provider breakdown.

import { Link, useNavigate } from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Card, Pill, TableBox, Td, th } from '@/components/ui/kit'
import { ChoiceMenu, Popover } from '@/components/ui/popover'
import { cn } from '@/lib/cn'
import {
  type AnalyticsOverview,
  type MetricValue,
  platformName,
  type TrendSeries,
} from '@/lib/views'

export const RANGES = [7, 30, 90] as const
export type Range = (typeof RANGES)[number]

/** "3m ago", "9h ago", "2d ago". */
export function ago(when: Date | string | number): string {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(when).getTime()) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  if (minutes < 1440) return `${Math.round(minutes / 60)}h ago`
  return `${Math.round(minutes / 1440)}d ago`
}

const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)']
const LEADERS_SHOWN = 5
const PROVIDERS_SHOWN = 3

export const num = (value: number | null | undefined, digits = 1, unit = '') =>
  value == null ? '—' : `${value.toFixed(digits)}${unit}`

const day = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })

/** The value one window ago, or null when there was nothing to compare with. */
function previous(metric: MetricValue): number | null {
  return metric.deltaAvailable && metric.value != null && metric.delta != null
    ? metric.value - metric.delta
    : null
}

export const providerNames = (providers: { id: string; displayName: string }[]) =>
  Object.fromEntries(
    providers.map((p) => [p.id, p.id === 'openai' ? platformName(p.id) : p.displayName]),
  )

/** The range, provider and segment menus. They write to the URL, so tabs share them. */
export function FilterBar({
  range,
  provider,
  segment,
  providers,
  segments,
  note,
}: {
  range: Range
  provider: string | undefined
  segment: string | undefined
  providers: { id: string; displayName: string }[]
  segments: string[]
  note?: ReactNode
}) {
  const navigate = useNavigate()
  const names = providerNames(providers)
  const setFilter = (patch: { range?: Range; provider?: string; segment?: string }) =>
    navigate({ to: '.', search: (prev) => ({ ...prev, ...patch }), replace: true })

  return (
    <div className="flex flex-wrap items-center gap-2">
      <ChoiceMenu
        label={`Last ${range} days`}
        value={range}
        options={RANGES.map((r) => ({ id: r, label: `Last ${r} days` }))}
        onChange={(id) => setFilter({ range: id })}
      />
      {note}
      <ChoiceMenu
        label={provider ? (names[provider] ?? provider) : 'All providers'}
        value={provider}
        options={[
          { id: undefined, label: 'All providers' },
          ...providers.map((p) => ({ id: p.id, label: names[p.id] })),
        ]}
        onChange={(id) => setFilter({ provider: id })}
      />
      <ChoiceMenu
        label={segment ?? 'All segments'}
        value={segment}
        options={[
          { id: undefined, label: 'All segments' },
          ...segments.map((s) => ({ id: s, label: s })),
        ]}
        onChange={(id) => setFilter({ segment: id })}
      />
    </div>
  )
}

export function Overview({
  data,
  projectId,
  range,
  provider,
  segment,
  stale,
}: {
  data: AnalyticsOverview
  projectId: string
  range: Range
  provider: string | undefined
  segment: string | undefined
  stale: boolean
}) {
  const { overview, window } = data
  const names = providerNames(data.providers)

  return (
    <div className={cn('flex flex-col gap-8', stale && 'opacity-60')} aria-busy={stale}>
      <FilterBar
        range={range}
        provider={provider}
        segment={segment}
        providers={data.providers}
        segments={overview.topicRankings.map((t) => t.topic)}
        note={
          !overview.visibilityScore.deltaAvailable && (
            <span className="text-muted">Comparable prior period unavailable</span>
          )
        }
      />

      {window.answerCount === 0 ? (
        <Card title={provider || segment ? 'No answers match these filters' : 'No answers yet'}>
          <p className="text-sm">
            {provider || segment
              ? 'Pick another provider or segment, or a longer range.'
              : `Add prompts, then run a scan. Answers from ${data.providers.length} platforms fill this page.`}
          </p>
          {!provider && !segment && (
            <Link
              to="/p/$projectId"
              params={{ projectId }}
              search={{ tab: 'prompts' }}
              className="mt-3 inline-block text-sm font-medium text-primary underline underline-offset-4"
            >
              Go to prompts
            </Link>
          )}
        </Card>
      ) : (
        <Body data={data} names={names} provider={provider} />
      )}
    </div>
  )
}

function Body({
  data,
  names,
  provider,
}: {
  data: AnalyticsOverview
  names: Record<string, string>
  provider: string | undefined
}) {
  const { overview, window } = data
  const brand = data.project.brandName
  const metrics = [
    { label: 'Visibility score', metric: overview.visibilityScore, unit: '%', better: 'up' },
    { label: 'Citation share', metric: overview.citationShare, unit: '%', better: 'up' },
    { label: 'Avg position', metric: overview.averagePosition, unit: '', better: 'down' },
  ] as const

  return (
    <>
      <Section
        title="Since the previous period"
        description={`${window.label} against ${window.comparisonLabel.toLowerCase()}, over ${window.answerCount.toLocaleString()} answers.`}
      >
        <div className="grid grid-cols-1 border-y border-border sm:grid-cols-3 sm:divide-x sm:divide-border">
          {metrics.map(({ label, metric, unit, better }) => (
            <div
              key={label}
              className="border-t border-border py-4 first:border-t-0 sm:border-t-0 sm:px-5 sm:first:pl-0"
            >
              <p className="label-mono">{label}</p>
              <p className="mt-2 flex items-baseline gap-2">
                <span className="text-[26px]/8 font-medium">{num(metric.value, 1, unit)}</span>
                <Change metric={metric} unit={unit ? ' pts' : ' places'} better={better} />
              </p>
              <p className="mt-2 text-muted">Previous {num(previous(metric), 1, unit)}</p>
            </div>
          ))}
        </div>
      </Section>

      <VisibilityChart data={data} provider={provider} metrics={metrics} />

      <Section
        title="Topics"
        description={`How visible ${brand} is in the answers for each topic.`}
      >
        <Card>
          {overview.topicRankings.length === 0 ? (
            <p>No topics yet. Tag prompts with a topic.</p>
          ) : (
            <TableBox>
              <thead>
                <tr>
                  <th className={th}>Topic</th>
                  <th className={th}>Visibility</th>
                  <th className={th}>Answers</th>
                </tr>
              </thead>
              <tbody>
                {overview.topicRankings.map((topic) => (
                  <tr key={topic.topic}>
                    <Td className="font-medium">
                      {topic.topic}{' '}
                      <span className="text-xs text-muted">{topic.promptCount} prompts</span>
                    </Td>
                    <Td label="Visibility">
                      {num(topic.visibilityScore.value, 1, '%')}
                      <Delta metric={topic.visibilityScore} unit=" pts" />
                    </Td>
                    <Td label="Answers">{topic.answerCount.toLocaleString()}</Td>
                  </tr>
                ))}
              </tbody>
            </TableBox>
          )}
        </Card>
      </Section>

      <ProviderBreakdown data={data} names={names} selected={provider} />

      {overview.changeFeed.length > 0 && (
        <Section title="Recent changes" description="Visibility moves by provider.">
          <Card>
            <ul className="divide-y divide-border">
              {overview.changeFeed.map((item) => (
                <li key={item.providerId} className="flex flex-wrap gap-x-3 py-2">
                  <span className="font-medium">{names[item.providerId] ?? item.providerId}</span>
                  <span>
                    Visibility {item.delta > 0 ? 'rose' : 'fell'} {Math.abs(item.delta).toFixed(1)}{' '}
                    pts to {item.value.toFixed(1)}%
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </Section>
      )}
    </>
  )
}

export function Section({
  title,
  description,
  action,
  children,
}: {
  title: string
  description: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2>{title}</h2>
          <p className="mt-1 text-muted">{description}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

/** A change next to a number, or nothing when there is none. */
function Delta({
  metric,
  unit,
  better = 'up',
}: {
  metric: MetricValue
  unit: string
  better?: 'up' | 'down'
}) {
  const delta = metric.deltaAvailable ? metric.delta : null
  if (delta == null || Math.abs(delta) < 0.05) return null
  return (
    <span
      className={cn(
        'ml-1.5 text-xs font-medium',
        (better === 'up' ? delta > 0 : delta < 0) ? 'text-success' : 'text-danger',
      )}
    >
      {delta > 0 ? '+' : '−'}
      {Math.abs(delta).toFixed(1)}
      {unit}
    </span>
  )
}

/** The headline change of a KPI: a signed number, "No change", or a dash. */
function Change({
  metric,
  unit,
  better,
}: {
  metric: MetricValue
  unit: string
  better: 'up' | 'down'
}) {
  if (!metric.deltaAvailable || metric.delta == null) return <span className="text-muted">—</span>
  if (Math.abs(metric.delta) < 0.05) return <span className="text-muted">No change</span>
  return <Delta metric={metric} unit={unit} better={better} />
}

function VisibilityChart({
  data,
  provider,
  metrics,
}: {
  data: AnalyticsOverview
  provider: string | undefined
  metrics: readonly { label: string; metric: MetricValue; unit: string }[]
}) {
  const { overview, window } = data
  const providers = provider ? 1 : window.providerCount
  const trend = overview.trend
  const [hidden, setHidden] = useState<string[]>([])
  const [dots, setDots] = useState(true)
  const [fullScale, setFullScale] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const leaders = expanded ? overview.leaderboard : overview.leaderboard.slice(0, LEADERS_SHOWN)
  const own = overview.leaderboard.find((r) => r.brand.isOwned)
  const brand = data.project.brandName

  return (
    <Section
      title="Visibility score"
      description={`How often ${brand} appears in AI answers across ${providers} ${providers === 1 ? 'provider' : 'providers'}.`}
      action={
        <Popover label="Chart config" className="left-auto right-0 w-60">
          {() => (
            <div className="flex flex-col gap-3 p-2">
              <fieldset className="flex flex-col gap-1.5">
                <legend className="label-mono mb-1">Brands</legend>
                {trend.brands.map((b) => (
                  <label key={b.key} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={!hidden.includes(b.key)}
                      onChange={(e) =>
                        setHidden(
                          e.target.checked ? hidden.filter((k) => k !== b.key) : [...hidden, b.key],
                        )
                      }
                    />
                    <span className="truncate">{b.name}</span>
                  </label>
                ))}
              </fieldset>
              <fieldset className="flex flex-col gap-1.5">
                <legend className="label-mono mb-1">Chart</legend>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={dots}
                    onChange={(e) => setDots(e.target.checked)}
                  />
                  Show data points
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={fullScale}
                    onChange={(e) => setFullScale(e.target.checked)}
                  />
                  Scale to 100%
                </label>
              </fieldset>
            </div>
          )}
        </Popover>
      }
    >
      <div className="grid grid-cols-1 rounded-lg border border-border bg-card lg:grid-cols-2 lg:divide-x lg:divide-border">
        <div className="min-w-0 p-4 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="grid min-w-0 flex-1 grid-cols-1 sm:grid-cols-3">
              {metrics.map(({ label, metric, unit }) => (
                <div
                  key={label}
                  className="border-t border-border py-2 first:border-t-0 sm:border-t sm:pr-3"
                >
                  <p className="label-mono">{label}</p>
                  <p className="mt-1 text-xl font-medium">{num(metric.value, 1, unit)}</p>
                </div>
              ))}
            </div>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Download chart data as CSV"
              title="Download CSV"
              onClick={() => downloadTrend(trend)}
            >
              <Icon name="download" />
            </Button>
          </div>
          <p className="mb-4 mt-3 text-muted">
            {window.answerCount.toLocaleString()} answers · {providers}{' '}
            {providers === 1 ? 'provider' : 'providers'} · {window.label}
          </p>
          <TrendChart trend={trend} hidden={hidden} dots={dots} fullScale={fullScale} />
        </div>

        <div className="flex min-w-0 flex-col border-t border-border p-4 max-lg:border-t sm:p-6 lg:border-t-0">
          <h3 className="font-medium">Visibility leaderboard</h3>
          <ol className="mt-3 flex-1">
            {leaders.map((row) => (
              <li
                key={row.brand.key}
                className="flex items-center gap-3 border-t border-border py-3 first:border-t-0"
              >
                <span className="w-5 text-muted">{row.rank ?? '—'}.</span>
                <span
                  aria-hidden="true"
                  className={cn(
                    'grid size-5 shrink-0 place-items-center rounded-full border border-border text-[10px] uppercase',
                    row.brand.isOwned && 'border-primary bg-primary text-primary-foreground',
                  )}
                >
                  {row.brand.name.slice(0, 1)}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">{row.brand.name}</span>
                {row.brand.isOwned && <span className="text-muted">you</span>}
                <span className="w-14 text-right font-medium">
                  {num(row.visibilityScore, 1, '%')}
                </span>
                <span className="w-14 text-right text-xs">
                  {row.delta && Math.abs(row.delta) >= 0.05 ? (
                    <span className={row.delta > 0 ? 'text-success' : 'text-danger'}>
                      {row.delta > 0 ? '+' : '−'}
                      {Math.abs(row.delta).toFixed(1)}
                    </span>
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </span>
              </li>
            ))}
          </ol>
          {own && (
            <p className="mt-4 text-center text-muted">
              {brand} named in {own.mentions.toLocaleString()} of{' '}
              {window.answerCount.toLocaleString()} answers
            </p>
          )}
          {overview.leaderboard.length > LEADERS_SHOWN && (
            <div className="mt-3 text-center">
              <Button
                size="sm"
                variant="outline"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? 'Collapse' : 'Expand'}
              </Button>
            </div>
          )}
        </div>
      </div>
    </Section>
  )
}

/** The top of the y axis: the next round number above the highest score. */
function axisTop(max: number): number {
  return [10, 20, 50].find((step) => max <= step) ?? 100
}

export function TrendChart({
  trend,
  hidden,
  dots,
  fullScale,
}: {
  trend: TrendSeries
  hidden: string[]
  dots: boolean
  fullScale: boolean
}) {
  const { points } = trend
  const shown = trend.brands
    .map((brand, i) => ({ brand, color: SERIES[i % SERIES.length] }))
    .filter(({ brand }) => !hidden.includes(brand.key))
  if (points.length < 2) return <p>Not enough days to draw a trend yet.</p>

  const scores = shown.flatMap(({ brand }) => points.map((p) => p.scores[brand.key] ?? 0))
  const top = fullScale ? 100 : axisTop(Math.max(0, ...scores))
  const x = (i: number) => (i / (points.length - 1)) * 100
  const y = (score: number) => 100 - (Math.min(score, top) / top) * 100
  const ticks = [0, 1 / 3, 2 / 3, 1].map((t) => Math.round(t * top))
  // A day without a score breaks the line instead of drawing a zero.
  const path = (key: string) =>
    points
      .flatMap((p, i) => {
        const score = p.scores[key]
        return score == null ? [null] : [`${x(i).toFixed(2)},${y(score).toFixed(2)}`]
      })
      .reduce<string>(
        (d, point, i, all) =>
          point === null ? d : `${d}${i === 0 || all[i - 1] === null ? 'M' : 'L'}${point} `,
        '',
      )

  return (
    <figure>
      <div className="relative h-60 pl-10 pr-2">
        <div className="relative size-full">
          {ticks.map((tick) => (
            <div
              key={tick}
              className="absolute inset-x-0 border-t border-dashed border-border"
              style={{ top: `${y(tick)}%` }}
            >
              <span className="absolute -left-10 w-8 -translate-y-1/2 text-right text-xs text-muted">
                {tick}%
              </span>
            </div>
          ))}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 size-full overflow-visible"
            role="img"
            aria-label={`Visibility score by day for ${shown.map(({ brand }) => brand.name).join(', ')}`}
          >
            {shown.map(({ brand, color }) => (
              <path
                key={brand.key}
                d={path(brand.key)}
                fill="none"
                stroke={color}
                strokeWidth={brand.isOwned ? 2.5 : 1.75}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
          {dots &&
            shown.flatMap(({ brand, color }) =>
              points.map((p, i) => {
                const score = p.scores[brand.key]
                return score == null ? null : (
                  <span
                    key={`${brand.key}-${p.date}`}
                    title={`${brand.name}, ${day(p.date)}: ${score.toFixed(1)}%`}
                    className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full"
                    style={{ left: `${x(i)}%`, top: `${y(score)}%`, background: color }}
                  />
                )
              }),
            )}
        </div>
      </div>
      <div className="mt-2 flex justify-between pl-10 pr-2 text-xs text-muted">
        <span>{day(points[0].date)}</span>
        {points.length > 2 && <span>{day(points[Math.floor((points.length - 1) / 2)].date)}</span>}
        <span>{day(points[points.length - 1].date)}</span>
      </div>
      <figcaption className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {shown.map(({ brand, color }) => (
          <span key={brand.key} className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-3 rounded-full" style={{ background: color }} />
            {brand.name}
          </span>
        ))}
      </figcaption>
    </figure>
  )
}

function ProviderBreakdown({
  data,
  names,
  selected,
}: {
  data: AnalyticsOverview
  names: Record<string, string>
  selected: string | undefined
}) {
  const [expanded, setExpanded] = useState(false)
  const rows = data.overview.providerBreakdown
  const shown = expanded ? rows : rows.slice(0, PROVIDERS_SHOWN)

  return (
    <Section
      title="Provider breakdown"
      description={`Where ${data.project.brandName} is winning and losing, by answer engine.`}
    >
      <Card>
        <TableBox>
          <thead>
            <tr>
              <th className={th}>Provider</th>
              <th className={th}>Visibility</th>
              <th className={th}>Citation share</th>
              <th className={th}>Avg position</th>
              <th className={th}>Answers</th>
              <th className={th}>Status</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr
                key={row.providerId}
                className={row.providerId === selected ? 'bg-primary-soft' : ''}
              >
                <Td className="pl-2 font-medium">{names[row.providerId] ?? row.providerId}</Td>
                <Td label="Visibility">
                  {num(row.visibilityScore.value, 1, '%')}
                  <Delta metric={row.visibilityScore} unit=" pts" />
                </Td>
                <Td label="Citation share">
                  {num(row.citationShare.value, 1, '%')}
                  <Delta metric={row.citationShare} unit=" pts" />
                </Td>
                <Td label="Avg position">
                  {num(row.averagePosition.value, 1)}
                  <Delta metric={row.averagePosition} unit=" places" better="down" />
                </Td>
                <Td label="Answers">{row.answerCount.toLocaleString()}</Td>
                <Td label="Status">
                  <Pill tone={row.status === 'degraded' ? 'bad' : 'neutral'}>
                    {row.status === 'active' ? 'Active' : row.status === 'off' ? 'Off' : 'Degraded'}
                  </Pill>
                </Td>
              </tr>
            ))}
          </tbody>
        </TableBox>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          {rows.length > PROVIDERS_SHOWN ? (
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
            Showing 1 – {shown.length} of {rows.length} providers
          </span>
        </div>
      </Card>
    </Section>
  )
}

function downloadTrend(trend: TrendSeries) {
  const lines = [
    'date,brand,visibility_score',
    ...trend.points.flatMap((p) =>
      trend.brands.map((b) => [p.date, JSON.stringify(b.name), p.scores[b.key] ?? ''].join(',')),
    ),
  ]
  const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }))
  const link = Object.assign(document.createElement('a'), { href: url, download: 'visibility.csv' })
  link.click()
  URL.revokeObjectURL(url)
}
