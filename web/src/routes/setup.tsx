import { useMutation, useQuery } from '@tanstack/react-query'
import { createRoute, Link } from '@tanstack/react-router'
import { type FormEvent, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, Problem, ScanStatus, useScan } from '@/components/ui/kit'
import { api, type ProjectSummary, queryClient } from '@/lib/api'
import type { components } from '@/lib/api-types'
import { cn } from '@/lib/cn'
import type { AnalyticsOverview } from '@/lib/views'
import { shellRoute } from '@/routes/shell'

export const setupRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/start',
  component: Setup,
})

type SiteDraft = components['schemas']['SiteDraft']
type Row = { id: string; text: string; intent: string; topic: string }
type Rival = { id: string; name: string; domain: string; on: boolean }
// Row keys. Not crypto.randomUUID: it is missing on a plain-http LAN host.
let seq = 0

const STEPS = [
  'Website',
  'Market',
  'Audience',
  'Profile',
  'Competitors',
  'Prompts',
  'Quick check',
] as const
const MARKETS = [
  ['US', 'United States'],
  ['GB', 'United Kingdom'],
  ['ES', 'Spain'],
  ['DE', 'Germany'],
  ['FR', 'France'],
  ['BR', 'Brazil'],
] as const
const LANGUAGES = [
  ['en', 'English'],
  ['es', 'Spanish'],
  ['de', 'German'],
  ['fr', 'French'],
  ['pt', 'Portuguese'],
] as const
const INTENTS = [
  ['pain_point', 'Pain point'],
  ['exploring', 'Exploring options'],
  ['ready_to_buy', 'Ready to buy'],
] as const
const MAX_COMPETITORS = 5
const MAX_PROMPTS = 50

const post = (path: string, body: unknown, method = 'POST') =>
  api(path, { method, body: JSON.stringify(body) })

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 text-sm font-medium">
      <label htmlFor={id}>{label}</label>
      {children}
    </div>
  )
}

const textarea =
  'min-h-28 w-full rounded-md border border-input bg-card px-3 py-2 text-sm font-normal'
const select = 'h-8 w-full rounded-md border border-input bg-card px-2 text-sm font-normal'

function Setup() {
  const [step, setStep] = useState(0)
  const [project, setProject] = useState<ProjectSummary>()
  const [form, setForm] = useState({
    name: '',
    domain: '',
    market: 'US',
    language: 'en',
    audience: '',
    description: '',
  })
  const [rivals, setRivals] = useState<Rival[]>([])
  const [rows, setRows] = useState<Row[]>([])
  const [draftId, setDraftId] = useState<string>()
  const [draftError, setDraftError] = useState<unknown>()
  const [seeded, setSeeded] = useState(false)
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm({ ...form, [key]: e.target.value })

  const draft = useQuery({
    queryKey: ['site-draft', draftId],
    queryFn: () => api<SiteDraft>(`/v1/site-drafts/${draftId}`),
    enabled: !!draftId,
    refetchInterval: (q) =>
      ['done', 'failed'].includes(q.state.data?.status ?? '') || q.state.error ? false : 2000,
  })
  const drafting =
    !!draftId && !draft.error && !['done', 'failed'].includes(draft.data?.status ?? '')

  useEffect(() => {
    const d = draft.data?.draft
    if (seeded || !d) return
    setSeeded(true)
    setForm((f) => ({
      ...f,
      description: f.description || d.description,
      audience: f.audience || d.audiences.map((a) => `${a.title}: ${a.description}`).join('\n'),
    }))
    setRivals(
      d.competitors
        .slice(0, MAX_COMPETITORS)
        .map((c) => ({ id: String(seq++), name: c.name, domain: c.domain ?? '', on: true })),
    )
    setRows(
      d.topics.flatMap((t) =>
        t.prompts.map((p) => ({
          id: String(seq++),
          text: p.text,
          intent: p.intent,
          topic: t.name,
        })),
      ),
    )
  }, [draft.data, seeded])

  const next = useMutation({
    mutationFn: async () => {
      if (step === 0 && !project) {
        const created = await api<ProjectSummary>('/v1/projects', {
          method: 'POST',
          body: JSON.stringify({ name: form.name.trim(), domain: form.domain.trim() }),
        })
        setProject(created)
        await queryClient.invalidateQueries({ queryKey: ['projects'] })
        await queryClient.invalidateQueries({ queryKey: ['me'] })
      }
      if (step === 2 && !draftId) {
        // A failed start is not a stop: the user fills in the next steps by hand.
        try {
          const started = await api<SiteDraft>('/v1/site-drafts', {
            method: 'POST',
            body: JSON.stringify({
              projectId: project?.id,
              locale: `${form.language}-${form.market}`,
              audience: form.audience.trim() || undefined,
            }),
          })
          setDraftId(started.id)
        } catch (error) {
          setDraftError(error)
        }
      }
      if (step === 3) {
        await post(
          '/v1/brand',
          {
            positioning: form.description.trim(),
            ...(form.audience.trim() ? { audience: form.audience.trim() } : {}),
          },
          'PATCH',
        )
      }
      const picked = rivals.filter((r) => r.on && r.name.trim())
      if (step === 4 && picked.length > 0) {
        await post('/v1/brand/competitors', { competitors: picked.map((r) => r.name.trim()) })
      }
      const kept = rows.filter((r) => r.text.trim())
      if (step === 5 && kept.length > 0) {
        await post('/v1/prompts/bulk', {
          prompts: kept.map((r) => ({
            text: r.text.trim(),
            intent: r.intent,
            ...(r.topic ? { topic: r.topic } : {}),
          })),
        })
      }
    },
    onSuccess: () => setStep(step + 1),
  })

  function submit(event: FormEvent) {
    event.preventDefault()
    next.mutate()
  }
  const back = () => {
    next.reset()
    setStep(step - 1)
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5">
      <div>
        <h1>{HEADINGS[step]}</h1>
        <ol className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="Steps">
          {STEPS.map((name, i) => (
            <li
              key={name}
              aria-current={i === step ? 'step' : undefined}
              className={cn(
                i === step
                  ? 'font-semibold text-primary'
                  : i < step
                    ? 'text-foreground'
                    : 'text-muted',
              )}
            >
              {i + 1}. {name}
            </li>
          ))}
        </ol>
      </div>

      <Card>
        {step < 6 ? (
          <form onSubmit={submit} className="flex flex-col gap-4">
            {step === 0 && (
              <>
                <Field id="name" label="Company name">
                  <Input
                    id="name"
                    required
                    maxLength={80}
                    value={form.name}
                    onChange={set('name')}
                    disabled={!!project}
                    autoComplete="organization"
                  />
                </Field>
                <Field id="domain" label="Website">
                  <Input
                    id="domain"
                    required
                    placeholder="acme.com"
                    value={form.domain}
                    onChange={set('domain')}
                    disabled={!!project}
                    autoComplete="url"
                  />
                </Field>
              </>
            )}
            {step === 1 && (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="market" label="Market">
                  <select
                    id="market"
                    className={select}
                    value={form.market}
                    onChange={set('market')}
                  >
                    {MARKETS.map(([code, name]) => (
                      <option key={code} value={code}>
                        {name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field id="language" label="Language">
                  <select
                    id="language"
                    className={select}
                    value={form.language}
                    onChange={set('language')}
                  >
                    {LANGUAGES.map(([code, name]) => (
                      <option key={code} value={code}>
                        {name}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
            )}
            {step === 2 && (
              <Field id="audience" label="Who buys from you?">
                <textarea
                  id="audience"
                  className={textarea}
                  maxLength={2000}
                  placeholder="Owners of small shops who run a team of two to ten"
                  value={form.audience}
                  onChange={set('audience')}
                />
              </Field>
            )}
            {step === 3 && (
              <>
                <DraftState
                  drafting={drafting}
                  error={draftError ?? draft.error}
                  draft={draft.data}
                />
                <Field id="description" label="What does your company do?">
                  <textarea
                    id="description"
                    className={textarea}
                    required
                    minLength={3}
                    maxLength={2000}
                    value={form.description}
                    onChange={set('description')}
                  />
                </Field>
                <Field id="audience" label="Audiences">
                  <textarea
                    id="audience"
                    className={textarea}
                    maxLength={2000}
                    value={form.audience}
                    onChange={set('audience')}
                  />
                </Field>
              </>
            )}
            {step === 4 && <Competitors rivals={rivals} setRivals={setRivals} />}
            {step === 5 && <Prompts rows={rows} setRows={setRows} />}
            {next.error && <Problem error={next.error} />}
            <div className="flex flex-wrap items-center gap-2">
              {step > 0 && (
                <Button type="button" variant="ghost" onClick={back}>
                  Back
                </Button>
              )}
              <Button type="submit" className="ml-auto" disabled={next.isPending}>
                {next.isPending ? 'Saving…' : 'Continue'}
              </Button>
            </div>
          </form>
        ) : (
          <QuickCheck project={project} />
        )}
      </Card>
    </div>
  )
}

const HEADINGS = [
  'Which website do you want to track?',
  'Where do your buyers search?',
  'Who buys from you?',
  'How should we describe you?',
  'Who do you compete with?',
  'Which questions should we watch?',
  'Quick check',
]

function DraftState({
  drafting,
  error,
  draft,
}: {
  drafting: boolean
  error: unknown
  draft?: SiteDraft
}) {
  if (error) return <Problem error={error} />
  if (drafting)
    return (
      <p role="status" className="text-sm">
        Reading your website. The draft fills in the fields below in about a minute.
      </p>
    )
  if (draft?.status === 'failed')
    return (
      <div
        role="alert"
        className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
      >
        {draft.error ?? 'The draft failed.'}
      </div>
    )
  if (draft?.status === 'done')
    return (
      <p role="status" className="text-sm">
        We drafted this from your website. Edit it before you continue.
      </p>
    )
  return null
}

function Competitors({ rivals, setRivals }: { rivals: Rival[]; setRivals: (r: Rival[]) => void }) {
  const [name, setName] = useState('')
  const [domain, setDomain] = useState('')
  const on = rivals.filter((r) => r.on).length
  const add = () => {
    if (!name.trim()) return
    setRivals([
      ...rivals,
      { id: String(seq++), name: name.trim(), domain: domain.trim(), on: on < MAX_COMPETITORS },
    ])
    setName('')
    setDomain('')
  }
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="font-medium tabular-nums">
        Competitors ({on}/{MAX_COMPETITORS})
      </p>
      {rivals.length === 0 && <p>No suggestions yet. Add the brands buyers compare you with.</p>}
      <ul className="flex flex-col gap-2">
        {rivals.map((r, i) => (
          <li key={r.id}>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={r.on}
                disabled={!r.on && on >= MAX_COMPETITORS}
                onChange={(e) =>
                  setRivals(rivals.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))
                }
              />
              <span className="font-medium">{r.name}</span>
              {r.domain && <span className="text-muted">{r.domain}</span>}
            </label>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Input
          aria-label="Competitor name"
          placeholder="Name"
          className="min-w-0 flex-1"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Input
          aria-label="Competitor website"
          placeholder="rival.com"
          className="min-w-0 flex-1"
          value={domain}
          onChange={(e) => setDomain(e.target.value)}
        />
        <Button type="button" variant="outline" onClick={add}>
          Add competitor
        </Button>
      </div>
    </div>
  )
}

function Prompts({ rows, setRows }: { rows: Row[]; setRows: (r: Row[]) => void }) {
  const [text, setText] = useState('')
  const topics = [...new Set(rows.map((r) => r.topic))]
  const edit = (i: number, patch: Partial<Row>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const add = () => {
    if (!text.trim() || rows.length >= MAX_PROMPTS) return
    setRows([...rows, { id: String(seq++), text: text.trim(), intent: 'exploring', topic: '' }])
    setText('')
  }
  return (
    <div className="flex flex-col gap-4 text-sm">
      <p className="font-medium tabular-nums">
        Prompts ({rows.length}/{MAX_PROMPTS})
      </p>
      {rows.length === 0 && <p>No prompts yet. Add the questions buyers ask AI assistants.</p>}
      {topics.map((topic) => (
        <fieldset key={topic || 'none'} className="flex flex-col gap-2">
          <legend className="mb-1 font-medium">
            {topic || 'No topic'} ({rows.filter((r) => r.topic === topic).length})
          </legend>
          {rows.map((r, i) =>
            r.topic !== topic ? null : (
              <div key={r.id} className="flex flex-wrap gap-2 sm:flex-nowrap">
                <Input
                  aria-label="Prompt"
                  className="min-w-0 flex-1 basis-full sm:basis-auto"
                  value={r.text}
                  onChange={(e) => edit(i, { text: e.target.value })}
                />
                <select
                  aria-label="Intent"
                  className={cn(select, 'w-auto flex-1 sm:w-44 sm:flex-none')}
                  value={r.intent}
                  onChange={(e) => edit(i, { intent: e.target.value })}
                >
                  {INTENTS.map(([code, label]) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setRows(rows.filter((_, j) => j !== i))}
                >
                  Remove
                </Button>
              </div>
            ),
          )}
        </fieldset>
      ))}
      <div className="flex gap-2">
        <Input
          aria-label="New prompt"
          placeholder="What is the best CRM for a team of five?"
          className="min-w-0 flex-1"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="button" variant="outline" disabled={rows.length >= MAX_PROMPTS} onClick={add}>
          Add prompt
        </Button>
      </div>
    </div>
  )
}

function QuickCheck({ project }: { project?: ProjectSummary }) {
  const scan = useScan()
  const overview = useQuery({
    queryKey: ['overview', project?.id, 'setup'],
    queryFn: () =>
      api<AnalyticsOverview>(`/v1/analytics/overview?projectId=${project?.id}&rangeDays=7`),
    enabled: !!project && scan.isSuccess,
    refetchInterval: 10_000,
  })
  const board = (overview.data?.overview.leaderboard ?? []).filter(
    (r) => r.mentions > 0 || r.brand.isOwned,
  )
  const answers = overview.data?.window.answerCount ?? 0
  return (
    <div className="flex flex-col gap-4 text-sm">
      <p>
        The quick check asks every prompt on every platform and ranks the brands the answers name.
      </p>
      {!scan.isSuccess && (
        <Button className="self-start" disabled={scan.isPending} onClick={() => scan.mutate()}>
          {scan.isPending ? 'Starting…' : 'Run the quick check'}
        </Button>
      )}
      <ScanStatus scan={scan} />
      {scan.isSuccess && answers === 0 && (
        <p role="status">Waiting for the first answers. This list updates by itself.</p>
      )}
      {answers > 0 && (
        <table className="w-full text-left">
          <thead>
            <tr className="label-mono">
              <th className="py-2 pr-4">Rank</th>
              <th className="py-2 pr-4">Brand</th>
              <th className="py-2 text-right">Mentioned in</th>
            </tr>
          </thead>
          <tbody>
            {board.map((r) => (
              <tr
                key={r.brand.key}
                className={cn('border-t border-border', r.brand.isOwned && 'bg-surface')}
              >
                <td className="py-2 pr-4 tabular-nums">{r.rank ?? '–'}</td>
                <td className="py-2 pr-4 font-medium">
                  {r.brand.name}
                  {r.brand.isOwned && <span className="ml-2 font-normal text-muted">You</span>}
                </td>
                <td className="py-2 text-right tabular-nums">
                  {r.visibilityScore == null ? '–' : `${Math.round(r.visibilityScore)}%`}
                </td>
              </tr>
            ))}
          </tbody>
          <caption className="caption-bottom pt-2 text-left text-muted tabular-nums">
            Based on {answers} answers so far.
          </caption>
        </table>
      )}
      {overview.error && <Problem error={overview.error} />}
      {project && (
        <Link
          to="/p/$projectId"
          params={{ projectId: project.id }}
          className="text-sm font-medium text-primary underline underline-offset-4"
        >
          Open the dashboard
        </Link>
      )}
    </div>
  )
}
