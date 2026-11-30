// The Prompts tab: metrics for every tracked prompt, grouped by segment, with an edit mode.

import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Card, Loading, Problem, TableBox, Td, th } from '@/components/ui/kit'
import { Popover } from '@/components/ui/popover'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import type { PromptAnalytics, PromptMetrics, PromptRow, Prompts } from '@/lib/views'
import { FilterBar, type Range } from '@/routes/analytics/overview'
import { PromptEditor } from '@/routes/analytics/prompts-edit'

const NO_TOPIC = 'General'
const PAGE = 100
const MAX_PAGES = 20
const COLUMNS_KEY = 'prompt-columns'

type ColumnId = 'rank' | 'score' | 'change' | 'sov' | 'position' | 'cite' | 'answers'
type Values = Record<ColumnId, number | null>

/** `better` tells which direction is good, for the sort and the change color. */
const COLUMNS: {
  id: ColumnId
  label: string
  title: string
  digits: number
  unit: string
}[] = [
  { id: 'rank', label: 'Vis rank', title: 'Rank by visibility score', digits: 0, unit: '' },
  {
    id: 'score',
    label: 'Vis score',
    title: 'Answers that mention the brand',
    digits: 0,
    unit: '%',
  },
  {
    id: 'change',
    label: 'Scan change',
    title: 'Visibility score change against the previous period',
    digits: 1,
    unit: '',
  },
  { id: 'sov', label: 'SOV', title: 'Share of voice among the brands named', digits: 0, unit: '%' },
  {
    id: 'position',
    label: 'Avg pos',
    title: 'Average position in the answer',
    digits: 1,
    unit: '',
  },
  {
    id: 'cite',
    label: 'Cite share',
    title: 'Answers that cite the brand site',
    digits: 0,
    unit: '%',
  },
  { id: 'answers', label: 'Answers', title: 'Answers in the window', digits: 0, unit: '' },
]
const ALL_COLUMNS = COLUMNS.map((c) => c.id)

type Sort = { column: ColumnId; desc: boolean } | null

type Row = {
  id: string
  text: string
  segment: string
  values: Values
  nowMentioned: boolean
}

type Group = { segment: string; rows: Row[]; values: Values }

function valuesOf(m: PromptMetrics): Values {
  const delta = m.visibilityScore.deltaAvailable ? m.visibilityScore.delta : null
  return {
    rank: m.visibilityRank,
    score: m.visibilityScore.value,
    change: delta,
    sov: m.shareOfVoice.value,
    position: m.averagePosition.value,
    cite: m.citationShare.value,
    answers: m.executions,
  }
}

function toRow(prompt: PromptRow): Row {
  const { visibilityScore: v } = prompt.metrics
  return {
    id: prompt.id,
    text: prompt.text,
    segment: prompt.topic || NO_TOPIC,
    values: valuesOf(prompt.metrics),
    // A score that was zero in the previous period and is above zero now.
    nowMentioned:
      v.deltaAvailable &&
      v.value != null &&
      v.delta != null &&
      v.value > 0 &&
      v.value - v.delta < 0.05,
  }
}

const changed = (row: Row) => row.values.change != null && Math.abs(row.values.change) >= 0.05

/** Rates are pooled over answers, so a prompt with more answers weighs more. */
function aggregate(rows: Row[]): Values {
  const mean = (id: 'score' | 'change' | 'sov' | 'position' | 'cite') => {
    let sum = 0
    let weight = 0
    for (const row of rows) {
      const value = row.values[id]
      if (value == null) continue
      const w = Math.max(row.values.answers ?? 0, 1)
      sum += value * w
      weight += w
    }
    return weight === 0 ? null : sum / weight
  }
  return {
    rank: null,
    score: mean('score'),
    change: mean('change'),
    sov: mean('sov'),
    position: mean('position'),
    cite: mean('cite'),
    answers: rows.reduce((total, row) => total + (row.values.answers ?? 0), 0),
  }
}

/** Compare for a column. Prompts with no value go last in either direction. */
function compare(sort: Sort) {
  const column = sort?.column ?? 'rank'
  const sign = sort ? (sort.desc ? -1 : 1) : 1
  return (a: Values, b: Values) => {
    const [x, y] = [a[column], b[column]]
    if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1
    return (x - y) * sign
  }
}

/** Segment figures cover the whole segment, whatever the search or change filter hides. */
function groupRows(rows: Row[], everyRow: Row[], sort: Sort): Group[] {
  const bySegment = new Map<string, Row[]>()
  for (const row of rows) bySegment.set(row.segment, [...(bySegment.get(row.segment) ?? []), row])
  const order = compare(sort)
  const groups = [...bySegment].map(([segment, members]) => ({
    segment,
    rows: [...members].sort((a, b) => order(a.values, b.values)),
    values: aggregate(everyRow.filter((r) => r.segment === segment)),
  }))
  // A segment's rank is its place by score. Sorting changes the order, never the rank.
  const byScore = [...groups].sort((a, b) =>
    compare({ column: 'score', desc: true })(a.values, b.values),
  )
  for (const group of groups)
    group.values.rank = group.values.score == null ? null : byScore.indexOf(group) + 1
  // A sort on the rank column puts the best segment first.
  const flip = sort?.column === 'rank' ? { column: 'score' as const, desc: !sort.desc } : sort
  const groupOrder = compare(flip ?? { column: 'score', desc: true })
  return groups.sort((a, b) => groupOrder(a.values, b.values) || a.segment.localeCompare(b.segment))
}

function format(id: ColumnId, value: number | null): string {
  if (value == null) return '—'
  const column = COLUMNS.find((c) => c.id === id)
  if (id === 'change')
    return `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(1)}`
  if (id === 'answers') return value.toLocaleString()
  return `${value.toFixed(column?.digits ?? 0)}${column?.unit ?? ''}`
}

/** `=`, `+`, `-`, `@` and control characters start a formula in a spreadsheet: quote them. */
function csvText(text: string): string {
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

export function promptsCsv(groups: Group[], columns: ColumnId[]): string {
  const shown = COLUMNS.filter((c) => columns.includes(c.id))
  const lines = [['Segment', 'Prompt', ...shown.map((c) => c.label)].map(csvText).join(',')]
  for (const group of groups)
    for (const row of group.rows)
      lines.push(
        [
          csvText(group.segment),
          csvText(row.text),
          ...shown.map((c) => (row.values[c.id] == null ? '' : String(row.values[c.id]))),
        ].join(','),
      )
  return `${lines.join('\r\n')}\r\n`
}

function download(name: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
}

async function fetchAll(projectId: string, range: Range, provider: string | undefined) {
  let first: PromptAnalytics | undefined
  const prompts: PromptRow[] = []
  let cursor: string | null | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = new URLSearchParams({ projectId, rangeDays: String(range), limit: String(PAGE) })
    if (provider) query.set('platform', provider)
    if (cursor) query.set('cursor', cursor)
    const data = await api<PromptAnalytics>(`/v1/analytics/prompts?${query}`)
    first ??= data
    prompts.push(...data.prompts)
    cursor = data.pageInfo.nextCursor
    if (!cursor) break
  }
  return first ? { ...first, prompts } : undefined
}

function loadColumns(): ColumnId[] {
  try {
    const saved = JSON.parse(localStorage.getItem(COLUMNS_KEY) ?? 'null')
    if (Array.isArray(saved)) return ALL_COLUMNS.filter((id) => saved.includes(id))
  } catch {
    // A broken saved value falls back to all columns.
  }
  return ALL_COLUMNS
}

export function PromptsTab({
  projectId,
  range,
  provider,
  segment,
  editing,
  providers,
}: {
  projectId: string
  range: Range
  provider: string | undefined
  segment: string | undefined
  editing: boolean
  providers: { id: string; displayName: string }[]
}) {
  const navigate = useNavigate()
  const metrics = useQuery({
    queryKey: ['prompt-analytics', projectId, range, provider],
    queryFn: () => fetchAll(projectId, range, provider),
  })
  // The prompt list holds the segments, and the paused prompts that metrics leave out.
  const list = useQuery({
    queryKey: ['prompts', projectId],
    queryFn: () => api<Prompts>('/v1/prompts?list=tracked&limit=200'),
  })
  const segments = useMemo(
    () => [...new Set((list.data?.prompts ?? []).map((p) => p.topic || NO_TOPIC))].sort(),
    [list.data],
  )
  const setEditing = (edit: boolean) =>
    navigate({ to: '.', search: (prev) => ({ ...prev, edit: edit || undefined }), replace: true })

  return (
    <div className="flex flex-col gap-5">
      <FilterBar
        range={range}
        provider={provider}
        segment={segment}
        providers={providers}
        segments={segments}
      />
      {editing ? (
        <PromptEditor projectId={projectId} onDone={() => setEditing(false)} />
      ) : (
        <>
          {metrics.isPending && <Loading />}
          {metrics.error && <Problem error={metrics.error} />}
          {metrics.data && (
            <Analysis
              data={metrics.data}
              projectId={projectId}
              segment={segment}
              onEdit={() => setEditing(true)}
              stale={metrics.isFetching}
            />
          )}
        </>
      )}
    </div>
  )
}

function Analysis({
  data,
  projectId,
  segment,
  onEdit,
  stale,
}: {
  data: PromptAnalytics
  projectId: string
  segment: string | undefined
  onEdit: () => void
  stale: boolean
}) {
  const [search, setSearch] = useState('')
  const [onlyChanged, setOnlyChanged] = useState(false)
  const [grouped, setGrouped] = useState(true)
  const [sort, setSort] = useState<Sort>(null)
  const [columns, setColumns] = useState(loadColumns)
  const [open, setOpen] = useState<string[]>([])

  const all = useMemo(() => data.prompts.map(toRow), [data])
  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase()
    return all.filter(
      (r) =>
        (!segment || r.segment === segment) &&
        (!onlyChanged || changed(r)) &&
        (!term || r.text.toLowerCase().includes(term) || r.segment.toLowerCase().includes(term)),
    )
  }, [all, segment, onlyChanged, search])
  const groups = useMemo(
    () =>
      grouped
        ? groupRows(filtered, all, sort)
        : [
            {
              segment: '',
              rows: [...filtered].sort((a, b) => compare(sort)(a.values, b.values)),
              values: aggregate(filtered),
            },
          ],
    [filtered, all, grouped, sort],
  )

  const shown = COLUMNS.filter((c) => columns.includes(c.id))
  const cited = all.filter((r) => (r.values.cite ?? 0) > 0).length
  // A search or a change filter opens every segment, so a match is never hidden.
  const forced = !!search.trim() || onlyChanged
  const isOpen = (name: string) => !grouped || forced || open.includes(name)
  const everyOpen = groups.every((g) => isOpen(g.segment))
  const comparison = data.window.comparisonLabel ?? 'the previous period'

  function toggleColumn(id: ColumnId) {
    const next = ALL_COLUMNS.filter((c) => (c === id ? !columns.includes(c) : columns.includes(c)))
    setColumns(next)
    localStorage.setItem(COLUMNS_KEY, JSON.stringify(next))
  }
  function sortBy(column: ColumnId) {
    // First click: best first. Second: reverse. Third: back to the default order.
    const best = column !== 'rank' && column !== 'position'
    setSort(
      !sort || sort.column !== column
        ? { column, desc: best }
        : sort.desc === best
          ? { column, desc: !best }
          : null,
    )
  }

  if (all.length === 0)
    return (
      <Card title="No prompts yet">
        <p>Add prompts to track how AI answers name your brand.</p>
        <Button size="sm" className="mt-3" onClick={onEdit}>
          Edit prompts
        </Button>
      </Card>
    )

  return (
    <section className={cn('flex flex-col gap-3', stale && 'opacity-60')} aria-busy={stale}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Ring value={cited} total={all.length} />
          <div>
            <h2>Prompt analysis</h2>
            <p className="text-muted">
              {cited} of {all.length} prompts cited in {data.window.answerCount.toLocaleString()}{' '}
              answers
            </p>
          </div>
        </div>
        <Button size="sm" variant="outline" onClick={onEdit}>
          Edit prompts
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative">
          <span className="sr-only">Search prompts</span>
          <Icon name="search" className="absolute left-2 top-1.5 size-3.5 text-muted" />
          <input
            type="search"
            placeholder="Search prompts"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-7 w-44 rounded-md border border-border bg-card pl-7 pr-2 sm:w-56"
          />
        </label>
        <button
          type="button"
          aria-pressed={onlyChanged}
          title={`Prompts whose visibility score moved against ${comparison.toLowerCase()}`}
          onClick={() => setOnlyChanged(!onlyChanged)}
          className={cn(
            'inline-flex h-7 items-center rounded-md border border-border px-2.5 font-medium hover:bg-primary-soft',
            onlyChanged ? 'bg-primary text-primary-foreground hover:bg-primary' : 'bg-card',
          )}
        >
          Changed since last scan
        </button>
        <button
          type="button"
          aria-pressed={grouped}
          onClick={() => setGrouped(!grouped)}
          className="inline-flex h-7 items-center rounded-md border border-border bg-card px-2.5 font-medium hover:bg-primary-soft"
        >
          Group by: {grouped ? 'Segment' : 'None'}
        </button>
        <Popover label="Columns" className="w-44">
          {() => (
            <fieldset className="flex flex-col">
              <legend className="sr-only">Columns</legend>
              {COLUMNS.map((c) => (
                <label
                  key={c.id}
                  className="flex h-8 items-center gap-2 rounded-md px-2.5 hover:bg-primary-soft"
                >
                  <input
                    type="checkbox"
                    checked={columns.includes(c.id)}
                    onChange={() => toggleColumn(c.id)}
                  />
                  {c.label}
                </label>
              ))}
            </fieldset>
          )}
        </Popover>
        <Button
          size="sm"
          variant="outline"
          className="gap-1.5"
          disabled={filtered.length === 0}
          onClick={() =>
            download(
              `openjam-prompts-${new Date().toISOString().slice(0, 10)}.csv`,
              promptsCsv(groups, columns),
            )
          }
        >
          <Icon name="download" className="size-3.5" />
          Export CSV
        </Button>
        {grouped && !forced && groups.length > 1 && (
          <Button
            size="sm"
            variant="ghost"
            className="ml-auto"
            onClick={() => setOpen(everyOpen ? [] : groups.map((g) => g.segment))}
          >
            {everyOpen ? 'Collapse all' : 'Expand all'}
          </Button>
        )}
      </div>

      <Card className="p-0 sm:p-0">
        {filtered.length === 0 ? (
          <p className="p-4">
            {onlyChanged
              ? 'No prompt changed since the last scan.'
              : 'No prompt matches these filters.'}
          </p>
        ) : (
          <div className="overflow-x-auto px-4">
            <TableBox>
              <thead>
                <tr>
                  <th className={cn(th, 'w-full min-w-64')}>Prompt</th>
                  {shown.map((c) => (
                    <th
                      key={c.id}
                      title={c.title}
                      aria-sort={
                        sort?.column === c.id ? (sort.desc ? 'descending' : 'ascending') : undefined
                      }
                      className={cn(th, 'text-right')}
                    >
                      <button type="button" className="uppercase" onClick={() => sortBy(c.id)}>
                        {c.label}
                        {sort?.column === c.id && (sort.desc ? ' ↓' : ' ↑')}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => (
                  <GroupRows
                    key={group.segment}
                    group={group}
                    grouped={grouped}
                    open={isOpen(group.segment)}
                    onToggle={() =>
                      setOpen(
                        open.includes(group.segment)
                          ? open.filter((s) => s !== group.segment)
                          : [...open, group.segment],
                      )
                    }
                    columns={shown}
                    projectId={projectId}
                    locked={forced}
                  />
                ))}
              </tbody>
            </TableBox>
          </div>
        )}
      </Card>
      <p className="text-muted">
        {filtered.length} of {all.length} prompts. Change is against {comparison.toLowerCase()}.
      </p>
    </section>
  )
}

function Cell({ id, value, label }: { id: ColumnId; value: number | null; label: string }) {
  const color =
    id === 'change' && value != null && Math.abs(value) >= 0.05
      ? value > 0
        ? 'text-success'
        : 'text-danger'
      : undefined
  return (
    <Td label={label} className={cn('text-right', color)}>
      {format(id, value)}
    </Td>
  )
}

function GroupRows({
  group,
  grouped,
  open,
  onToggle,
  columns,
  projectId,
  locked,
}: {
  group: Group
  grouped: boolean
  open: boolean
  onToggle: () => void
  columns: typeof COLUMNS
  projectId: string
  locked: boolean
}) {
  return (
    <>
      {grouped && (
        <tr className="bg-surface/60 font-medium">
          <Td className="max-sm:pl-0">
            <button
              type="button"
              aria-expanded={open}
              disabled={locked}
              onClick={onToggle}
              className="flex items-center gap-1.5 text-left"
            >
              <Icon
                name="next"
                className={cn('size-3.5 transition-transform', open && 'rotate-90')}
              />
              {group.segment}
              <span className="font-normal text-muted">{group.rows.length}</span>
            </button>
          </Td>
          {columns.map((c) => (
            <Cell key={c.id} id={c.id} label={c.label} value={group.values[c.id]} />
          ))}
        </tr>
      )}
      {open &&
        group.rows.map((row) => (
          <tr key={row.id}>
            <Td className={cn(grouped && 'pl-7 max-sm:pl-3')}>
              <Link
                to="/p/$projectId/prompts/$promptId"
                params={{ projectId, promptId: row.id }}
                className="underline-offset-4 hover:underline"
              >
                {row.text}
              </Link>
              {row.nowMentioned && (
                <span className="ml-2 whitespace-nowrap rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-xs font-medium text-success">
                  Now mentioned
                </span>
              )}
            </Td>
            {columns.map((c) => (
              <Cell key={c.id} id={c.id} label={c.label} value={row.values[c.id]} />
            ))}
          </tr>
        ))}
    </>
  )
}

/** A ring that fills as more prompts get cited. */
function Ring({ value, total }: { value: number; total: number }) {
  const r = 14
  const length = 2 * Math.PI * r
  return (
    <svg
      viewBox="0 0 36 36"
      className="size-9 shrink-0 -rotate-90"
      role="img"
      aria-label={`${value} of ${total} cited`}
    >
      <circle cx="18" cy="18" r={r} fill="none" strokeWidth="4" className="stroke-border" />
      <circle
        cx="18"
        cy="18"
        r={r}
        fill="none"
        strokeWidth="4"
        strokeLinecap="round"
        className="stroke-series-4"
        strokeDasharray={`${total ? (value / total) * length : 0} ${length}`}
      />
    </svg>
  )
}
