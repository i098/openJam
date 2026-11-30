// The chat API. Its routes are outside the `/v1` contract (so the chat is not a tool of itself),
// so the shapes are typed here.

import { ApiError } from '@/lib/api'

export type Attachment = { name: string; kind: 'csv' | 'image'; text?: string }

export type ChatMessage = {
  id: string
  role: 'user' | 'assistant' | 'tool'
  content: string
  toolName: string | null
  toolArgs: Record<string, unknown> | null
  /** `null` while a read tool runs; `pending` until the user approves or denies. */
  toolStatus: 'pending' | 'denied' | 'done' | 'failed' | null
  attachments: Attachment[]
  createdAt: string
}

export type ChatThread = { id: string; title: string | null; model: string; updatedAt: string }

export type ChatEvent =
  | { event: 'message'; message: ChatMessage }
  | { event: 'error'; error: string; code: string }
  | { event: 'done' }

/** Split an SSE buffer into whole events and the unfinished rest. */
export function parseEvents(buffer: string): { events: ChatEvent[]; rest: string } {
  const blocks = buffer.split('\n\n')
  const rest = blocks.pop() ?? ''
  const events: ChatEvent[] = []
  for (const block of blocks) {
    let name = ''
    let data = ''
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) name = line.slice(6).trim()
      else if (line.startsWith('data:')) data += line.slice(5).trim()
    }
    if (!data) continue
    const body = JSON.parse(data)
    if (name === 'message') events.push({ event: 'message', message: body })
    else if (name === 'error') events.push({ event: 'error', error: body.error, code: body.code })
    else if (name === 'done') events.push({ event: 'done' })
  }
  return { events, rest }
}

/** POST to a chat route and call `onEvent` for each streamed event. */
export async function streamChat(
  path: string,
  body: unknown,
  onEvent: (event: ChatEvent) => void,
): Promise<void> {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok || !response.body) {
    const error = await response.json().catch(() => null)
    throw new ApiError(response.status, error?.code ?? 'error', error?.error ?? response.statusText)
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    const parsed = parseEvents(buffer + value)
    buffer = parsed.rest
    parsed.events.forEach(onEvent)
  }
}

/** Read a picked file: a CSV as text, an image by name only. */
export async function readAttachment(file: File): Promise<Attachment> {
  const csv = file.name.toLowerCase().endsWith('.csv') || file.type === 'text/csv'
  return csv
    ? { name: file.name, kind: 'csv', text: await file.text() }
    : { name: file.name, kind: 'image' }
}
