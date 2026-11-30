// The Accuracy tab: each recorded answer that names the brand, checked against the brand's own site.

import { useQuery } from '@tanstack/react-query'
import { Card, Loading, Pill, Problem, TableBox, Td, th } from '@/components/ui/kit'
import { api } from '@/lib/api'
import type { AnalyticsOverview, Answer, AnswerPage } from '@/lib/views'
import { providerNames, type Range, Section } from '@/routes/analytics/overview'

export type Verdict = 'accurate' | 'unverifiable'

/** An answer that cites the brand's own site backs its claim with the source; one that does not is unverifiable. */
export const verdict = (a: Answer): Verdict | null =>
  a.brandMentioned ? (a.ownDomainCited ? 'accurate' : 'unverifiable') : null

export function AccuracyTab({
  data,
  projectId,
  range,
  provider,
}: {
  data: AnalyticsOverview | undefined
  projectId: string
  range: Range
  provider?: string
}) {
  const names = providerNames(data?.providers ?? [])
  const answers = useQuery({
    queryKey: ['accuracy', projectId, range, provider],
    queryFn: () => {
      const since = new Date(Date.now() - range * 86_400_000).toISOString()
      const query = new URLSearchParams({ projectId, since, full: 'true', limit: '100' })
      if (provider) query.set('platform', provider)
      return api<AnswerPage>(`/v1/answers?${query}`)
    },
  })
  const claims = (answers.data?.answers ?? []).flatMap((a) => {
    const v = verdict(a)
    return v ? [{ answer: a, verdict: v }] : []
  })
  const byProvider = [...new Set(claims.map((c) => c.answer.platform))].map(
    (id) => [id, claims.filter((c) => c.answer.platform === id)] as const,
  )
  const accurate = claims.filter((c) => c.verdict === 'accurate').length

  return (
    <Section
      title="Claim accuracy"
      description="Answers that name your brand. A claim is accurate when the answer cites your own site, and unverifiable when it cites no page of yours."
    >
      {answers.isPending && <Loading />}
      {answers.error && <Problem error={answers.error} />}
      {answers.data &&
        (claims.length === 0 ? (
          <Card>
            <p className="text-muted">No answer in this range names your brand yet.</p>
          </Card>
        ) : (
          <>
            <Card title="By provider">
              <p className="mb-3 text-muted">
                {accurate} of {claims.length} claims cite your site.
              </p>
              <TableBox>
                <thead>
                  <tr>
                    <th className={th}>Provider</th>
                    <th className={th}>Claims</th>
                    <th className={th}>Accurate</th>
                    <th className={th}>Unverifiable</th>
                  </tr>
                </thead>
                <tbody>
                  {byProvider.map(([id, rows]) => {
                    const ok = rows.filter((c) => c.verdict === 'accurate').length
                    return (
                      <tr key={id}>
                        <Td className="font-medium">{names[id] ?? id}</Td>
                        <Td label="Claims">{rows.length}</Td>
                        <Td label="Accurate">{ok}</Td>
                        <Td label="Unverifiable">{rows.length - ok}</Td>
                      </tr>
                    )
                  })}
                </tbody>
              </TableBox>
            </Card>
            <Card title="Claims">
              <ul className="flex flex-col divide-y divide-border">
                {claims.map(({ answer, verdict }) => (
                  <li key={answer.id} className="py-3">
                    <p className="text-muted">
                      {new Date(answer.observedAt).toLocaleDateString()} ·{' '}
                      {names[answer.platform] ?? answer.platform}
                      {verdict === 'accurate' ? (
                        <Pill tone="good">Accurate</Pill>
                      ) : (
                        <Pill tone="warn">Unverifiable</Pill>
                      )}
                    </p>
                    {answer.promptText && <p className="mt-1 font-medium">{answer.promptText}</p>}
                    {answer.answer.text && (
                      <p className="mt-1 line-clamp-3 text-muted">{answer.answer.text}</p>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          </>
        ))}
    </Section>
  )
}
