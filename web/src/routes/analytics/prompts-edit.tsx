// Edit mode of the Prompts tab: prompts by topic, with add, edit, pause and remove.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Card, Loading, Pill, Problem } from '@/components/ui/kit'
import { api } from '@/lib/api'
import type { AddPromptResult, Prompt, Prompts } from '@/lib/views'

const NO_TOPIC = 'General'

function useChanged() {
  const client = useQueryClient()
  return () => {
    client.invalidateQueries({ queryKey: ['prompts'] })
    client.invalidateQueries({ queryKey: ['prompt-analytics'] })
  }
}

export function PromptEditor({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const changed = useChanged()
  const list = useQuery({
    queryKey: ['prompts', projectId],
    queryFn: () => api<Prompts>('/v1/prompts?list=tracked&limit=200'),
  })
  const [adding, setAdding] = useState<string | null>(null)
  const prompts = list.data?.prompts ?? []
  const groups = new Map<string, Prompt[]>()
  for (const prompt of prompts) {
    const topic = prompt.topic || NO_TOPIC
    groups.set(topic, [...(groups.get(topic) ?? []), prompt])
  }
  const topics = [...groups.keys()]

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2>Edit prompts</h2>
          {list.data?.counts && (
            <p className="text-muted">
              {list.data.counts.tracked} tracked, {list.data.counts.paused} paused
            </p>
          )}
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setAdding(adding === '' ? null : '')}>
            New topic
          </Button>
          <Button size="sm" onClick={onDone}>
            Done
          </Button>
        </div>
      </div>

      {adding === '' && (
        <Card title="New topic">
          <AddForm
            askTopic
            topics={topics}
            onAdded={() => {
              setAdding(null)
              changed()
            }}
          />
        </Card>
      )}
      {list.isPending && <Loading />}
      {list.error && <Problem error={list.error} />}
      {list.data && prompts.length === 0 && adding !== '' && (
        <Card title="No prompts yet">
          <AddForm topics={topics} onAdded={changed} />
        </Card>
      )}
      {[...groups].map(([topic, members]) => (
        <Card key={topic}>
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">
              {topic} <span className="font-normal text-muted">{members.length}</span>
            </h3>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setAdding(adding === topic ? null : topic)}
            >
              Add prompt
            </Button>
          </div>
          {adding === topic && (
            <div className="my-2">
              <AddForm
                topic={topic === NO_TOPIC ? undefined : topic}
                topics={topics}
                onAdded={changed}
              />
            </div>
          )}
          <ul className="divide-y divide-border">
            {members.map((prompt) => (
              <EditRow key={prompt.id} prompt={prompt} topics={topics} onChanged={changed} />
            ))}
          </ul>
        </Card>
      ))}
    </section>
  )
}

function AddForm({
  topic,
  askTopic,
  topics,
  onAdded,
}: {
  topic?: string
  askTopic?: boolean
  topics: string[]
  onAdded: () => void
}) {
  const [text, setText] = useState('')
  const [name, setName] = useState('')
  const add = useMutation({
    mutationFn: () => {
      const chosen = (askTopic ? name : (topic ?? '')).trim()
      return api<AddPromptResult>('/v1/prompts', {
        method: 'POST',
        body: JSON.stringify({ text: text.trim(), ...(chosen ? { topic: chosen } : {}) }),
      })
    },
    onSuccess: () => {
      setText('')
      setName('')
      onAdded()
    },
  })
  function submit(event: FormEvent) {
    event.preventDefault()
    add.mutate()
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <div className="flex flex-col gap-2 sm:flex-row">
        {askTopic && (
          <>
            <Input
              aria-label="Topic name"
              placeholder="Topic name"
              required
              maxLength={80}
              list="topic-options"
              className="sm:max-w-56"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <datalist id="topic-options">
              {topics.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </>
        )}
        <Input
          aria-label="Prompt text"
          placeholder="What would a customer ask an AI?"
          required
          minLength={3}
          maxLength={500}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <Button type="submit" disabled={add.isPending}>
          Add
        </Button>
      </div>
      {add.data?.existing && <p role="status">You already track this prompt.</p>}
      {add.data && !add.data.existing && add.data.cap >= 0 && (
        <p role="status">
          {add.data.activeCount} of {add.data.cap} prompt slots used.
        </p>
      )}
      {add.error && <Problem error={add.error} />}
    </form>
  )
}

function EditRow({
  prompt,
  topics,
  onChanged,
}: {
  prompt: Prompt
  topics: string[]
  onChanged: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(prompt.text)
  const [topic, setTopic] = useState(prompt.topic ?? '')
  const paused = prompt.status === 'paused'
  const change = useMutation({
    mutationFn: (request: { path: string; method: string; body?: unknown }) =>
      api(request.path, {
        method: request.method,
        body: request.body === undefined ? undefined : JSON.stringify(request.body),
      }),
    onSuccess: () => {
      setEditing(false)
      onChanged()
    },
  })

  return (
    <li className="flex flex-col gap-2 py-3">
      {editing ? (
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault()
            change.mutate({
              path: `/v1/prompts/${prompt.id}`,
              method: 'PATCH',
              body: { text: text.trim(), topic: topic.trim() || null },
            })
          }}
        >
          <Input
            aria-label="Prompt text"
            required
            minLength={3}
            maxLength={500}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <Input
            aria-label="Topic"
            placeholder="Topic"
            list={`topics-${prompt.id}`}
            className="sm:max-w-48"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
          />
          <datalist id={`topics-${prompt.id}`}>
            {topics
              .filter((t) => t !== NO_TOPIC)
              .map((t) => (
                <option key={t} value={t} />
              ))}
          </datalist>
          <Button type="submit" size="sm" disabled={change.isPending}>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="min-w-0 flex-1 basis-64 font-medium">
            {prompt.text}
            {paused && <Pill tone="warn">paused</Pill>}
            {!prompt.scored && <Pill tone="warn">Not scored: names a brand</Pill>}
          </span>
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
              Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={change.isPending}
              onClick={() =>
                change.mutate({
                  path: `/v1/prompts/${prompt.id}/pause`,
                  method: 'POST',
                  body: { paused: !paused },
                })
              }
            >
              {paused ? 'Resume' : 'Pause'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={change.isPending}
              onClick={() => {
                if (window.confirm('Remove this prompt? Its answers stay in the history.')) {
                  change.mutate({ path: `/v1/prompts/${prompt.id}`, method: 'DELETE' })
                }
              }}
            >
              Remove
            </Button>
          </div>
        </div>
      )}
      {change.error && <Problem error={change.error} />}
    </li>
  )
}
