// The Competitors tab: share of voice, the brand trend, the detail table and the pinned list editor.

import { Link } from '@tanstack/react-router'
import { useState } from 'react'
import { BrandMark, CompetitorEditor } from '@/components/competitor-editor'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, TableBox, Td, th } from '@/components/ui/kit'
import { cn } from '@/lib/cn'
import type { AnalyticsOverview, LeaderboardEntry } from '@/lib/views'
import { FilterBar, num, type Range, Section, TrendChart } from '@/routes/analytics/overview'

const ROWS_SHOWN = 10

export function CompetitorsTab({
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
  const [editing, setEditing] = useState(false)
  const { overview, window } = data
  const brand = data.project.brandName
  const rows = [...overview.leaderboard].sort(
    (a, b) => (b.shareOfVoice ?? -1) - (a.shareOfVoice ?? -1),
  )

  return (
    <div className={cn('flex flex-col gap-8', stale && 'opacity-60')} aria-busy={stale}>
      <FilterBar
        range={range}
        provider={provider}
        segment={segment}
        providers={data.providers}
        segments={overview.topicRankings.map((t) => t.topic)}
      />

      <Section
        title="Share of voice"
        description={`${brand} against tracked competitors, ${window.label.toLowerCase()}.`}
        action={
          <Button size="sm" variant="outline" onClick={() => setEditing(!editing)}>
            {editing ? 'Done' : 'Edit competitors'}
          </Button>
        }
      >
        {editing && <CompetitorEditor projectId={projectId} />}
        {rows.length === 0 ? (
          <Card>
            <p>No brands named yet. Run a scan to fill this tab.</p>
          </Card>
        ) : (
          <div className="grid grid-cols-1 rounded-lg border border-border bg-card lg:grid-cols-2 lg:divide-x lg:divide-border">
            <ShareBars rows={rows} />
            <ShareLeaderboard rows={rows} />
          </div>
        )}
      </Section>

      <Section
        title="Visibility trend"
        description="Mention rate by day for each brand with the most mentions."
      >
        <Card>
          <TrendChart trend={overview.trend} hidden={[]} dots fullScale={false} />
        </Card>
      </Section>

      <CompetitorDetail rows={rows} brand={brand} projectId={projectId} />
    </div>
  )
}

function ShareBars({ rows }: { rows: LeaderboardEntry[] }) {
  const shown = rows.slice(0, 6)
  return (
    <div className="min-w-0 p-4 sm:p-6">
      <h3 className="font-medium">Share of voice</h3>
      <p className="mt-1 text-xl font-medium tabular-nums">
        {num(rows.find((r) => r.brand.isOwned)?.shareOfVoice, 1, '%')}
      </p>
      <div
        role="img"
        aria-label={`Share of voice: ${shown.map((r) => `${r.brand.name} ${num(r.shareOfVoice, 1, '%')}`).join(', ')}`}
        className="mt-6 flex h-56 items-end gap-3 border-b border-border"
      >
        {shown.map((row, i) => (
          <div key={row.brand.key} className="flex h-full min-w-0 flex-1 flex-col justify-end">
            <span className="mb-1 text-center text-xs tabular-nums">
              {num(row.shareOfVoice, 1, '%')}
            </span>
            <div
              className="mx-auto w-full max-w-10 rounded-t"
              style={{
                height: `${row.shareOfVoice ?? 0}%`,
                background: `var(--series-${(i % 4) + 1})`,
              }}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex gap-3">
        {shown.map((row) => (
          <span key={row.brand.key} className="flex min-w-0 flex-1 justify-center">
            <BrandMark name={row.brand.name} owned={row.brand.isOwned} />
          </span>
        ))}
      </div>
    </div>
  )
}

function ShareLeaderboard({ rows }: { rows: LeaderboardEntry[] }) {
  const ownRank = rows.findIndex((r) => r.brand.isOwned) + 1
  return (
    <div className="min-w-0 border-t border-border p-4 sm:p-6 lg:border-t-0">
      <h3 className="font-medium">Share of voice leaderboard</h3>
      <p className="mt-1">
        <span className="text-xl font-medium tabular-nums">#{ownRank || '—'}</span>{' '}
        <span className="text-muted">of {rows.length} brands</span>
      </p>
      <ol className="mt-3">
        {rows.slice(0, 8).map((row, i) => (
          <li
            key={row.brand.key}
            className={cn(
              'flex items-center gap-3 border-t border-border px-1 py-3 first:border-t-0',
              row.brand.isOwned && 'bg-primary-soft',
            )}
          >
            <span className="w-5 text-muted tabular-nums">{i + 1}.</span>
            <BrandMark name={row.brand.name} owned={row.brand.isOwned} />
            <span className="min-w-0 flex-1 truncate font-medium">{row.brand.name}</span>
            {row.brand.isOwned && <span className="text-muted">you</span>}
            <span className="w-16 text-right font-medium tabular-nums">
              {num(row.shareOfVoice, 1, '%')}
            </span>
          </li>
        ))}
      </ol>
    </div>
  )
}

function CompetitorDetail({
  rows,
  brand,
  projectId,
}: {
  rows: LeaderboardEntry[]
  brand: string
  projectId: string
}) {
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState(false)
  const matching = rows.filter((r) => r.brand.name.toLowerCase().includes(search.toLowerCase()))
  const shown = expanded ? matching : matching.slice(0, ROWS_SHOWN)

  return (
    <Section
      title="Competitor detail"
      description={`Every brand the answer engines named next to ${brand}.`}
      action={
        <Input
          type="search"
          aria-label="Search brands"
          placeholder="Search brands"
          className="w-56"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      }
    >
      <Card>
        <TableBox>
          <thead>
            <tr>
              <th className={th}>Rank</th>
              <th className={th}>Brand</th>
              <th className={th}>Share of voice</th>
              <th className={th}>Visibility</th>
              <th className={th}>Cited</th>
              <th className={th}>Avg position</th>
              <th className={th}>Mentions</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.brand.key} className={row.brand.isOwned ? 'bg-primary-soft' : ''}>
                <Td className="pl-2 tabular-nums">{rows.indexOf(row) + 1}.</Td>
                <Td>
                  <span className="flex items-center gap-2 whitespace-nowrap">
                    <BrandMark name={row.brand.name} owned={row.brand.isOwned} />
                    {row.brand.isOwned ? (
                      <span className="font-medium">
                        {row.brand.name} <span className="text-muted">you</span>
                      </span>
                    ) : (
                      <Link
                        to="/p/$projectId"
                        params={{ projectId }}
                        search={(prev) => ({ ...prev, tab: 'answers', brand: row.brand.name })}
                        className="font-medium hover:underline"
                        title={`Answers that name ${row.brand.name}`}
                      >
                        {row.brand.name}
                      </Link>
                    )}
                  </span>
                </Td>
                <Td label="Share of voice" className="tabular-nums">
                  {num(row.shareOfVoice, 1, '%')}
                </Td>
                <Td label="Visibility" className="tabular-nums">
                  {num(row.visibilityScore, 1, '%')}
                </Td>
                <Td label="Cited" className="tabular-nums">
                  {num(row.citationShare, 1, '%')}
                </Td>
                <Td label="Avg position" className="tabular-nums">
                  {num(row.averagePosition, 1)}
                </Td>
                <Td label="Mentions" className="tabular-nums">
                  {row.mentions.toLocaleString()}
                </Td>
              </tr>
            ))}
          </tbody>
        </TableBox>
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
            Showing {shown.length} of {matching.length} brands
          </span>
        </div>
      </Card>
    </Section>
  )
}

/** The pinned competitors: add, rename and remove. */
