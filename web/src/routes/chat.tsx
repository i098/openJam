// Pulse (the project home with the chat box) and the chat page with threads, a model picker and
// tool-approval cards.

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createRoute, Link, useNavigate } from '@tanstack/react-router'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Problem } from '@/components/ui/kit'
import { api, errorText } from '@/lib/api'
import type { components } from '@/lib/api-types'
import {
  type Attachment,
  type ChatMessage,
  type ChatThread,
  readAttachment,
  streamChat,
} from '@/lib/chat'
import { cn } from '@/lib/cn'
import { ago, STATUS_LABELS } from '@/lib/views'
import { KINDS, kindCounts, OPEN } from '@/routes/plan'
import { shellRoute } from '@/routes/shell'

type Actions = components['schemas']['Actions']
type AnalyticsOverview = components['schemas']['AnalyticsOverview']
type Draft = { text: string; attachments: Attachment[] }

const PULSE_QUESTIONS = [
  'Which sources do AI engines cite for my prompts?',
  'Where do engines recommend competitors but not me?',
  'How did my AI visibility change this month?',
  'What should I work on this week?',
  'Which page should I update first?',
  'Which competitor takes the most answers from me?',
  'What changed since the last scan?',
]

/** A starter that ends in `…` goes into the box for the user to finish; the rest send at once. */
const CHAT_STARTERS = [
  'Where am I weak in AI answers?',
  'Add prompts about …',
  'Draft a page for my weakest prompt',
  'Connect GitHub so I can publish',
]

// The first message of a new thread, from Pulse or an empty chat, for the thread page to send.
let handoff: Draft | null = null

export const pulseRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/p/$projectId/pulse',
  component: Pulse,
})

export const chatRoute = createRoute({
  getParentRoute: () => shellRoute,
  path: '/p/$projectId/chat',
  validateSearch: (s: Record<string, unknown>): { thread?: string } => ({
    thread: typeof s.thread === 'string' ? s.thread : undefined,
  }),
  component: Chat,
})

/** Make a thread for `draft` and open it. The thread page sends the draft. */
function useStartThread(projectId: string) {
  const navigate = useNavigate()
  const client = useQueryClient()
  return async (draft: Draft) => {
    const thread = await api<ChatThread>('/v1/chat/threads', { method: 'POST', body: '{}' })
    handoff = draft
    client.invalidateQueries({ queryKey: ['chat-threads'] })
    await navigate({
      to: '/p/$projectId/chat',
      params: { projectId },
      search: { thread: thread.id },
    })
  }
}

function Pulse() {
  const { projectId } = pulseRoute.useParams()
  const me = shellRoute.useLoaderData()
  const start = useStartThread(projectId)
  const [error, setError] = useState<unknown>(null)
  const overview = useQuery({
    queryKey: ['pulse-overview', projectId],
    queryFn: () =>
      api<AnalyticsOverview>(`/v1/analytics/overview?${new URLSearchParams({ projectId })}`),
  })
  const first = (me.user.name || me.user.email).split(/[\s@]/)[0]
  const send = (draft: Draft) => start(draft).catch(setError)

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 pt-4 sm:pt-12">
      <h1 className="text-center text-2xl sm:text-3xl">What should we work on, {first}?</h1>
      <Composer
        large
        placeholder="Tell openJam about your product, or paste your site link"
        onSend={send}
      />
      {error != null && <Problem error={error} />}
      <section aria-labelledby="try-asking">
        <h2 id="try-asking" className="label-mono px-1 pb-1">
          Try asking
        </h2>
        <ul>
          {PULSE_QUESTIONS.map((q) => (
            <li key={q}>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-3 rounded-md px-1 py-1.5 text-left hover:bg-primary-soft"
                onClick={() => send({ text: q, attachments: [] })}
              >
                {q}
                <Icon name="send" className="text-muted" />
              </button>
            </li>
          ))}
        </ul>
      </section>
      {overview.data && (
        <p className="text-center text-muted">
          <span className="tabular-nums">{overview.data.promptsTracked}</span> prompts tracked for{' '}
          {overview.data.project.brandName}.
          {overview.data.lastScanAt && ` Last scan ${ago(overview.data.lastScanAt)}.`}
        </p>
      )}
      <PlanTeaser projectId={projectId} />
    </div>
  )
}

/** The top of the content plan, with a tab for each kind of action. */
function PlanTeaser({ projectId }: { projectId: string }) {
  const [kind, setKind] = useState<string | undefined>()
  // The same query as the content plan page, so the two share one cache entry.
  const list = useQuery({
    queryKey: ['actions', undefined],
    queryFn: () => api<Actions>(`/v1/actions?limit=100&status=${OPEN.join(',')}`),
  })
  if (!list.data) return null
  const actions = list.data.actions
  const counts = kindCounts(actions)
  const shown = (kind ? actions.filter((a) => a.kind === kind) : actions).slice(0, 4)
  return (
    <section aria-label="Content plan" className="flex flex-col gap-2">
      <div
        role="tablist"
        aria-label="Action kind"
        className="flex overflow-x-auto border-b border-border"
      >
        {[{ id: undefined, label: 'All' }, ...KINDS].map((k) => (
          <button
            key={k.label}
            type="button"
            role="tab"
            aria-selected={kind === k.id}
            onClick={() => setKind(k.id)}
            className="-mb-px flex items-center gap-1.5 whitespace-nowrap border-b-2 border-transparent px-2.5 py-2 text-muted hover:text-foreground aria-selected:border-primary aria-selected:font-medium aria-selected:text-foreground"
          >
            {k.label}
            <span className="font-mono text-xs tabular-nums">{counts[k.id ?? 'all']}</span>
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <p className="py-6 text-center text-muted">No actions here yet.</p>
      ) : (
        <ul className="divide-y divide-border">
          {shown.map((a) => (
            <li key={a.id}>
              <Link
                to="/p/$projectId/plan/$actionId"
                params={{ projectId, actionId: a.id }}
                className="flex flex-col gap-0.5 px-1 py-2.5 hover:bg-primary-soft"
              >
                <span className="truncate">{a.title}</span>
                <span className="text-xs text-muted">
                  {KINDS.find((k) => k.id === a.kind)?.label ?? a.kind} ·{' '}
                  {STATUS_LABELS[a.status] ?? a.status}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link
        to="/p/$projectId/plan"
        params={{ projectId }}
        className="self-center text-sm text-primary"
      >
        Open the content plan
      </Link>
    </section>
  )
}

function Chat() {
  const { projectId } = chatRoute.useParams()
  const { thread } = chatRoute.useSearch()
  // A new key per thread: each thread view starts clean and sends its own hand-off once.
  return <ThreadView key={thread ?? 'new'} projectId={projectId} thread={thread} />
}

function upsert(list: ChatMessage[], m: ChatMessage): ChatMessage[] {
  const rest = list.filter((x) => x.id !== m.id)
  return [...rest, m].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

function ThreadView({ projectId, thread }: { projectId: string; thread?: string }) {
  const client = useQueryClient()
  const start = useStartThread(projectId)
  const models = useQuery({
    queryKey: ['chat-models'],
    queryFn: () => api<{ models: { id: string }[] }>('/v1/chat/models'),
  })
  const saved = useQuery({
    queryKey: ['chat-thread', thread],
    queryFn: () => api<ChatThread & { messages: ChatMessage[] }>(`/v1/chat/threads/${thread}`),
    enabled: thread != null,
    staleTime: Number.POSITIVE_INFINITY,
  })
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [model, setModel] = useState('auto')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [text, setText] = useState('')
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!saved.data) return
    setMessages((live) => saved.data.messages.reduce(upsert, live))
    setModel(saved.data.model)
  }, [saved.data])

  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll on each new message
  useEffect(() => end.current?.scrollIntoView({ block: 'end' }), [messages.length])

  async function run(path: string, body: unknown) {
    setBusy(true)
    setError(null)
    try {
      await streamChat(path, body, (e) => {
        if (e.event === 'message') setMessages((list) => upsert(list, e.message))
        else if (e.event === 'error') setError(e.error)
      })
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
      client.invalidateQueries({ queryKey: ['chat-threads'] })
    }
  }

  function send(draft: Draft) {
    if (!thread) return start(draft).catch((e) => setError(errorText(e)))
    return run(`/v1/chat/threads/${thread}/messages`, { content: draft.text, model, ...draft })
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: send the hand-off once, on mount
  useEffect(() => {
    const draft = handoff
    handoff = null
    if (draft && thread) send(draft)
  }, [])

  const decide = (id: string, approve: boolean) =>
    run(`/v1/chat/threads/${thread}/tool-calls/${id}`, { approve })
  const waiting = messages.some((m) => m.toolStatus === 'pending')
  const title = saved.data?.title ?? 'New chat'

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-8rem)] w-full max-w-3xl flex-col gap-4">
      <h1 className="truncate text-base">{title}</h1>
      <div className="flex flex-1 flex-col gap-3">
        {messages.length === 0 && !busy && (
          <div className="m-auto flex w-full max-w-md flex-col gap-2 py-10">
            <h2 className="text-xl">Start with one of these</h2>
            <ul>
              {CHAT_STARTERS.map((s) => (
                <li key={s}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2.5 rounded-md px-1 py-1.5 text-left text-muted hover:bg-primary-soft hover:text-foreground"
                    onClick={() =>
                      s.endsWith('…') ? setText(s.slice(0, -1)) : send({ text: s, attachments: [] })
                    }
                  >
                    <Icon name="plus" />
                    <span className="flex-1">{s}</span>
                    <Icon name="next" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {messages.map((m) =>
          m.role === 'tool' ? (
            <ToolCard key={m.id} message={m} busy={busy} onDecide={(ok) => decide(m.id, ok)} />
          ) : (
            <Bubble key={m.id} message={m} />
          ),
        )}
        {busy && (
          <p role="status" className="text-sm text-muted">
            Working…
          </p>
        )}
        {error && (
          <p
            role="alert"
            className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive"
          >
            {error}
          </p>
        )}
        <div ref={end} />
      </div>
      <div className="sticky bottom-0 bg-background pb-2">
        <Composer
          placeholder={waiting ? 'Approve or deny the tool call first' : 'Write your message'}
          disabled={busy || waiting}
          text={text}
          onText={setText}
          onSend={send}
          picker={
            <select
              aria-label="Model"
              className="h-8 rounded-md border border-border bg-card px-2 text-sm"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            >
              <option value="auto">Auto</option>
              {models.data?.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id === 'openai' ? 'OpenAI' : 'Claude'}
                </option>
              ))}
            </select>
          }
        />
      </div>
    </div>
  )
}

function Bubble({ message }: { message: ChatMessage }) {
  const mine = message.role === 'user'
  return (
    <div className={cn('flex flex-col gap-1', mine && 'items-end')}>
      <div
        className={cn(
          'max-w-[85%] whitespace-pre-wrap break-words rounded-lg px-3 py-2',
          mine ? 'bg-primary-soft text-foreground' : 'border border-border bg-card',
        )}
      >
        {message.content}
      </div>
      {message.attachments.map((a) => (
        <span key={a.name} className="font-mono text-xs text-muted">
          {a.kind === 'csv' ? 'CSV' : 'Image'}: {a.name}
        </span>
      ))}
    </div>
  )
}

const TOOL_STATE: Record<string, string> = {
  pending: 'Needs your approval',
  done: 'Done',
  failed: 'Failed',
  denied: 'Denied',
}

function ToolCard({
  message,
  busy,
  onDecide,
}: {
  message: ChatMessage
  busy: boolean
  onDecide: (approve: boolean) => void
}) {
  const pending = message.toolStatus === 'pending'
  return (
    <div
      className={cn(
        'flex flex-col gap-2 rounded-lg border bg-card px-3 py-2 text-sm',
        pending ? 'border-primary' : 'border-border',
      )}
    >
      <div className="flex items-center gap-2">
        <Icon name="code" className="text-muted" />
        <span className="font-mono">{message.toolName}</span>
        <span className="ml-auto text-xs text-muted">
          {TOOL_STATE[message.toolStatus ?? ''] ?? 'Running'}
        </span>
      </div>
      <details>
        <summary className="cursor-pointer text-xs text-muted">Arguments and result</summary>
        <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-all font-mono text-xs">
          {JSON.stringify(message.toolArgs ?? {}, null, 2)}
          {message.content && `\n\n${message.content.slice(0, 4000)}`}
        </pre>
      </details>
      {pending && (
        <div className="flex gap-2">
          <Button disabled={busy} onClick={() => onDecide(true)}>
            Approve
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => onDecide(false)}>
            Deny
          </Button>
        </div>
      )}
    </div>
  )
}

function Composer({
  placeholder,
  onSend,
  large,
  disabled,
  picker,
  text: outer,
  onText,
}: {
  placeholder: string
  onSend: (draft: Draft) => unknown
  large?: boolean
  disabled?: boolean
  picker?: ReactNode
  text?: string
  onText?: (text: string) => void
}) {
  const [inner, setInner] = useState('')
  const text = outer ?? inner
  const setText = onText ?? setInner
  const [files, setFiles] = useState<Attachment[]>([])
  const picked = useRef<HTMLInputElement>(null)
  const ready = !disabled && (text.trim() !== '' || files.length > 0)

  function submit() {
    if (!ready) return
    onSend({ text: text.trim(), attachments: files })
    setText('')
    setFiles([])
  }

  return (
    <form
      className="flex flex-col gap-2 rounded-lg border border-border bg-card p-2.5 shadow-sm"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <textarea
        aria-label="Message"
        rows={large ? 3 : 1}
        className="w-full resize-none bg-transparent px-1 py-1 outline-none placeholder:text-muted"
        placeholder={placeholder}
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            submit()
          }
        }}
      />
      {files.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {files.map((f) => (
            <li
              key={f.name}
              className="flex items-center gap-1 rounded-md bg-primary-soft px-2 py-0.5 text-xs"
            >
              {f.name}
              <button
                type="button"
                aria-label={`Remove ${f.name}`}
                onClick={() => setFiles(files.filter((x) => x !== f))}
              >
                <Icon name="close" className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2">
        <input
          ref={picked}
          type="file"
          accept="image/*,.csv,text/csv"
          multiple
          hidden
          onChange={async (e) => {
            const chosen = await Promise.all([...(e.target.files ?? [])].map(readAttachment))
            setFiles((list) => [...list, ...chosen])
            e.target.value = ''
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Attach an image or CSV"
          title="Attach an image or CSV"
          onClick={() => picked.current?.click()}
        >
          <Icon name="attach" />
        </Button>
        <div className="ml-auto flex items-center gap-2">
          {picker}
          <Button type="submit" size="sm" aria-label="Send" disabled={!ready}>
            <Icon name="send" />
          </Button>
        </div>
      </div>
    </form>
  )
}

/** The project's chat threads, for the sidebar. */
export function ThreadList({ projectId, labelClass }: { projectId: string; labelClass: string }) {
  const threads = useQuery({
    queryKey: ['chat-threads'],
    queryFn: () => api<{ threads: ChatThread[] }>('/v1/chat/threads'),
  })
  return (
    <div className={cn('flex min-h-0 flex-col gap-0.5 overflow-y-auto px-2 pt-3', labelClass)}>
      <Link
        to="/p/$projectId/chat"
        params={{ projectId }}
        search={{}}
        activeOptions={{ includeSearch: true }}
        className="flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-primary-soft aria-[current=page]:bg-primary-soft"
      >
        <Icon name="chat" />
        New chat
      </Link>
      {threads.data?.threads.map((t) => (
        <Link
          key={t.id}
          to="/p/$projectId/chat"
          params={{ projectId }}
          search={{ thread: t.id }}
          activeOptions={{ includeSearch: true }}
          className="flex h-8 items-center gap-2 rounded-md px-2.5 text-sm hover:bg-primary-soft aria-[current=page]:bg-primary-soft aria-[current=page]:font-medium"
        >
          <span className="min-w-0 flex-1 truncate">{t.title ?? 'New chat'}</span>
          <span className="font-mono text-xs text-muted tabular-nums">
            {ago(t.updatedAt).replace(' ago', '')}
          </span>
        </Link>
      ))}
    </div>
  )
}
