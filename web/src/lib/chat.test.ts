import { expect, test } from 'bun:test'
import { parseEvents } from '@/lib/chat'

test('parseEvents keeps a half event for the next chunk and skips keep-alives', () => {
  const first = parseEvents(
    'event: message\ndata: {"id":"1","role":"user"}\n\n:\n\nevent: error\ndata: {"error":"no ',
  )
  expect(first.events).toEqual([{ event: 'message', message: { id: '1', role: 'user' } as never }])
  const second = parseEvents(
    `${first.rest}key","code":"unprocessable"}\n\nevent: done\ndata: {}\n\n`,
  )
  expect(second.events).toEqual([
    { event: 'error', error: 'no key', code: 'unprocessable' },
    { event: 'done' },
  ])
  expect(second.rest).toBe('')
})
