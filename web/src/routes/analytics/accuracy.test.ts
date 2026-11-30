import { expect, test } from 'bun:test'
import { matches } from '@/components/search-palette'
import type { Answer } from '@/lib/views'
import { verdict } from '@/routes/analytics/accuracy'

test('an answer that names the brand is accurate only when it cites the brand site', () => {
  const a = (brandMentioned: boolean | null, ownDomainCited: boolean | null) =>
    ({ brandMentioned, ownDomainCited }) as Answer
  expect(verdict(a(true, true))).toBe('accurate')
  expect(verdict(a(true, false))).toBe('unverifiable')
  expect(verdict(a(true, null))).toBe('unverifiable')
  expect(verdict(a(false, true))).toBeNull()
  expect(verdict(a(null, null))).toBeNull()
})

test('search matches every word in any order, ignoring case', () => {
  expect(matches('Best CRM for startups', 'crm best')).toBe(true)
  expect(matches('Best CRM for startups', 'crm pricing')).toBe(false)
  expect(matches('Anything', '')).toBe(true)
})
