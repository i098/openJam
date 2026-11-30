import { expect, test } from 'bun:test'
import { applyFormat } from '@/lib/markdown'

test('wrap formats surround the selection and keep it selected', () => {
  expect(applyFormat('a word here', 2, 6, 'bold')).toEqual({
    text: 'a **word** here',
    start: 4,
    end: 8,
  })
})

test('line formats prefix every touched line and replace an older prefix', () => {
  const r = applyFormat('intro\n# one\n- two', 8, 17, 'h2')
  expect(r.text).toBe('intro\n## one\n## two')
  expect(r.text.slice(r.start, r.end)).toBe('one\n## two')
})

test('a table goes in after the selection with the caret after it', () => {
  const r = applyFormat('x', 1, 1, 'table')
  expect(r.text.startsWith('x\n| Column')).toBe(true)
  expect(r.start).toBe(r.text.length)
})
