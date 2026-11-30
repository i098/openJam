import { expect, test } from 'bun:test'
import { lineDiff } from '@/lib/diff'

test('diff keeps shared lines and marks edits in order', () => {
  expect(lineDiff('a\nb\nc', 'a\nx\nc\nd')).toEqual([
    { op: ' ', text: 'a' },
    { op: '-', text: 'b' },
    { op: '+', text: 'x' },
    { op: ' ', text: 'c' },
    { op: '+', text: 'd' },
  ])
})

test('diff from nothing adds every line', () => {
  expect(lineDiff('', 'a\nb')).toEqual([
    { op: '+', text: 'a' },
    { op: '+', text: 'b' },
  ])
})
