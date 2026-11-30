// The Answers tab: recorded answers with provider, prompt, brand and sentiment filters.

import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Card, Loading, Pill, Problem } from '@/components/ui/kit'
import { ChoiceMenu } from '@/components/ui/popover'
import { api } from '@/lib/api'
import type { AnalyticsOverview, Answer, AnswerPage, Prompts } from '@/lib/views'
import { providerNames, RANGES, type Range, Section } from '@/routes/analytics/overview'

const PAGE = 10
const SENTIMENTS = ['positive', 'neutral', 'negative'] as const

export type AnswerFilters = {
  range: Range
  provider?: string
  prompt?: string
  brand?: string
  sentiment?: string
}

export function AnswersTab({
  data,
  projectId,
  filters,
}: {
  data: AnalyticsOverview | undefined
  projectId: string
  filters: AnswerFilters
}) {
  const { range, provider, prompt, brand, sentiment } = filters
  const navigate = useNavigate()
  const setFilter = (patch: Partial<AnswerFilters>) =>
    navigate({ to: '.', search: (prev) => ({ ...prev, ...patch }), replace: true })
  const names = providerNames(data?.providers ?? [])
  const prompts = useQuery({
    queryKey: ['prompts', 'tracked'],
    queryFn: () => api<Prompts>('/v1/prompts?list=tracked&limit=200'),
  })
  const brands = (data?.overview.leaderboard ?? []).filter((r) => !r.brand.isOwned)
  const promptText = prompts.data?.prompts.find((p) => p.id === prompt)?.text

  const answers = useInfiniteQuery({
    queryKey: ['answers', projectId, range, provider, prompt, brand, sentiment],
    initialPageParam: '',
    queryFn: ({ pageParam }) => {
      const since = new Date(Date.now() - range * 86_400_000).toISOString()
      const query = new URLSearchParams({ projectId, since, full: 'true', limit: String(PAGE) })
      if (provider) query.set('platform', provider)
      if (prompt) query.set('promptId', prompt)
      if (brand) query.set('competitor', brand)
      if (sentiment) query.set('sentiment', sentiment)
      if (pageParam) query.set('cursor', pageParam)
      return api<AnswerPage>(`/v1/answers?${query}`)
    },
    getNextPageParam: (last) => last.pageInfo.nextCursor ?? undefined,
  })
  const rows = answers.data?.pages.flatMap((page) => page.answers) ?? []

  return (
    <Section title="Answers" description="Recorded answers for the selected prompts.">
      <div className="flex flex-wrap items-center gap-2">
        <ChoiceMenu
          label={`Last ${range} days`}
          value={range}
          options={RANGES.map((r) => ({ id: r, label: `Last ${r} days` }))}
          onChange={(id) => setFilter({ range: id })}
        />
        <ChoiceMenu
          label={`Sentiment: ${sentiment ?? 'All'}`}
          value={sentiment}
          options={[
            { id: undefined, label: 'All' },
            ...SENTIMENTS.map((s) => ({ id: s as string | undefined, label: s })),
          ]}
          onChange={(id) => setFilter({ sentiment: id })}
        />
        <ChoiceMenu
          label={provider ? (names[provider] ?? provider) : 'All providers'}
          value={provider}
          options={[
            { id: undefined, label: 'All providers' },
            ...(data?.providers ?? []).map((p) => ({
              id: p.id as string | undefined,
              label: names[p.id],
            })),
          ]}
          onChange={(id) => setFilter({ provider: id })}
        />
        <ChoiceMenu
          label={
            <span className="block max-w-56 truncate">
              {promptText ? promptText : 'All prompts'}
            </span>
          }
          value={prompt}
          options={[
            { id: undefined, label: 'All prompts' },
            ...(prompts.data?.prompts ?? []).map((p) => ({
              id: p.id as string | undefined,
              label: p.text,
            })),
          ]}
          onChange={(id) => setFilter({ prompt: id })}
        />
        <ChoiceMenu
          label={brand ? `Names ${brand}` : 'All brands'}
          value={brand}
          options={[
            { id: undefined, label: 'All brands' },
            ...brands.map((r) => ({ id: r.brand.name as string | undefined, label: r.brand.name })),
          ]}
          onChange={(id) => setFilter({ brand: id })}
        />
      </div>

      {answers.isPending && <Loading />}
      {answers.error && <Problem error={answers.error} />}
      {answers.data && rows.length === 0 && (
        <Card>
          <p>No answers match. Run a scan or relax the filters.</p>
        </Card>
      )}
      {rows.length > 0 && (
        <ul className="rounded-lg border border-border bg-card">
          {rows.map((answer) => (
            <AnswerItem
              key={answer.id}
              answer={answer}
              provider={names[answer.platform] ?? answer.platform}
              topic={prompts.data?.prompts.find((p) => p.id === answer.promptId)?.topic}
            />
          ))}
        </ul>
      )}
      {answers.hasNextPage && (
        <Button
          variant="outline"
          className="w-full"
          disabled={answers.isFetchingNextPage}
          onClick={() => answers.fetchNextPage()}
        >
          {answers.isFetchingNextPage ? 'Loading…' : 'Load more answers'}
        </Button>
      )}
    </Section>
  )
}

function AnswerItem({
  answer,
  provider,
  topic,
}: {
  answer: Answer
  provider: string
  topic: string | null | undefined
}) {
  const [open, setOpen] = useState(false)
  const urls = (answer.citedUrls ?? []).map((u) => (typeof u === 'string' ? u : u.url))
  const text = answer.answer.text ?? 'No text stored for this answer.'
  const long = text.length > 400

  return (
    <li className="border-t border-border p-4 first:border-t-0 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-muted">
          <time dateTime={answer.observedAt}>
            {new Date(answer.observedAt).toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
            })}
          </time>
          {' · '}
          <span className="text-foreground">{provider}</span>
          {topic && ` · ${topic}`}
        </p>
        <p className="text-muted">
          {answer.position == null ? 'Not named' : `Position ${answer.position}`}
          {' · '}
          {answer.sentiment ?? 'Sentiment unknown'}
        </p>
      </div>
      {answer.promptText && <p className="mt-1 font-medium">“{answer.promptText}”</p>}
      <div className="mt-4 border-l-2 border-border pl-4">
        <p
          className={`whitespace-pre-line break-words leading-relaxed ${open || !long ? '' : 'line-clamp-3'}`}
        >
          {text}
        </p>
        {long && (
          <Button
            size="sm"
            variant="outline"
            className="mt-3"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            {open ? 'Show less' : 'Show full answer'}
          </Button>
        )}
      </div>
      {answer.brandsMentioned.length > 0 && (
        <p className="mt-4 flex flex-wrap items-center gap-y-1.5 text-muted">
          Brands named
          {answer.brandsMentioned.map((b) => (
            <Pill key={b.name}>
              {b.listRank ? `${b.listRank}. ` : ''}
              {b.name}
              {b.owned && ' (you)'}
            </Pill>
          ))}
        </p>
      )}
      {urls.length > 0 && (
        <p className="mt-3 break-all text-muted">
          Cited{' '}
          {urls.map((url, i) => (
            <span key={url}>
              {i > 0 && ' · '}
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className="text-foreground hover:underline"
              >
                {url.replace(/^https?:\/\/(www\.)?/, '')}
              </a>
            </span>
          ))}
        </p>
      )}
    </li>
  )
}
