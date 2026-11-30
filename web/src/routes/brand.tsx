// Settings pages over `/v1/brand`: the brand profile and the Context text agents read.
// Each save sends the version it started from, so a stale tab gets 409 instead of overwriting.

import { useMutation, useQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { CompetitorEditor } from '@/components/competitor-editor'
import { Button } from '@/components/ui/button'
import { Loading, Problem } from '@/components/ui/kit'
import { ApiError, api, type Me, queryClient } from '@/lib/api'
import type { components } from '@/lib/api-types'

type BrandProfile = components['schemas']['BrandProfile']
type Field = 'positioning' | 'audience' | 'productDescription' | 'tone' | 'preferences' | 'briefing'
type FieldSpec = { id: Field; title: string; hint: string; max: number; rows: number }

const textarea = 'w-full rounded-md border border-input bg-card px-3 py-2 text-sm sm:w-[28rem]'

const BRAND_FIELDS: FieldSpec[] = [
  {
    id: 'positioning',
    title: 'Positioning',
    hint: 'What you do and why buyers pick you, in one or two sentences.',
    max: 2000,
    rows: 3,
  },
  {
    id: 'audience',
    title: 'Audience',
    hint: 'Who buys from you: roles, company size, needs.',
    max: 2000,
    rows: 3,
  },
  {
    id: 'productDescription',
    title: 'Products',
    hint: 'The products and plans you sell.',
    max: 2000,
    rows: 4,
  },
  {
    id: 'tone',
    title: 'Voice',
    hint: 'How your writing sounds. For example: plain, direct, no hype.',
    max: 2000,
    rows: 2,
  },
]

const CONTEXT_FIELDS: FieldSpec[] = [
  {
    id: 'preferences',
    title: 'Preferences',
    hint: 'Short rules every agent run follows.',
    max: 3000,
    rows: 5,
  },
  {
    id: 'briefing',
    title: 'Briefing',
    hint: 'Background agents read before they write: facts, history, offers, words to avoid.',
    max: 50_000,
    rows: 16,
  },
]

function useProjectId(me: Me): string | undefined {
  const { projectId } = useParams({ strict: false })
  return projectId ?? me.project?.id
}

export function BrandPage({ me }: { me: Me }) {
  const projectId = useProjectId(me)
  if (!projectId) return <p>Create a project first.</p>
  return (
    <div className="flex flex-col gap-8">
      <BrandForm projectId={projectId} fields={BRAND_FIELDS} />
      <CompetitorEditor projectId={projectId} />
    </div>
  )
}

export function ContextPage({ me }: { me: Me }) {
  const projectId = useProjectId(me)
  if (!projectId) return <p>Create a project first.</p>
  return <BrandForm projectId={projectId} fields={CONTEXT_FIELDS} />
}

function BrandForm({ projectId, fields }: { projectId: string; fields: FieldSpec[] }) {
  const key = ['brand', projectId]
  const brand = useQuery({
    queryKey: key,
    queryFn: () => api<BrandProfile>(`/v1/brand?projectId=${projectId}`),
  })
  if (brand.isPending) return <Loading />
  if (brand.error) return <Problem error={brand.error} />
  return (
    <BrandEditor
      saved={brand.data}
      fields={fields}
      projectId={projectId}
      reload={async () => (await brand.refetch()).data}
    />
  )
}

function BrandEditor({
  saved,
  fields,
  projectId,
  reload,
}: {
  saved: BrandProfile
  fields: FieldSpec[]
  projectId: string
  reload: () => Promise<BrandProfile | undefined>
}) {
  const fromProfile = (p: BrandProfile) =>
    Object.fromEntries(fields.map((f) => [f.id, p[f.id] ?? '']))
  const [draft, setDraft] = useState(() => fromProfile(saved))
  const save = useMutation({
    mutationFn: () =>
      api<BrandProfile>(`/v1/brand?projectId=${projectId}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...draft, baseVersion: saved.version }),
      }),
    onSuccess: (next) => queryClient.setQueryData(['brand', projectId], next),
  })
  const dirty = fields.some((f) => (draft[f.id] ?? '').trim() !== (saved[f.id] ?? ''))
  const conflict = save.error instanceof ApiError && save.error.status === 409

  function submit(event: FormEvent) {
    event.preventDefault()
    save.mutate()
  }

  return (
    <form onSubmit={submit}>
      {fields.map((f) => {
        const value = draft[f.id] ?? ''
        return (
          <div
            key={f.id}
            className="flex flex-col gap-3 border-t border-border py-5 sm:flex-row sm:justify-between sm:gap-8"
          >
            <div className="sm:max-w-72">
              <label htmlFor={`brand-${f.id}`} className="text-base font-medium">
                {f.title}
              </label>
              <p className="mt-0.5 text-muted">{f.hint}</p>
              <p className="mt-1 text-xs text-muted tabular-nums">
                Up to {f.max.toLocaleString()} characters. {value.length.toLocaleString()} used.
              </p>
            </div>
            <textarea
              id={`brand-${f.id}`}
              className={textarea}
              rows={f.rows}
              maxLength={f.max}
              value={value}
              onChange={(e) => {
                setDraft({ ...draft, [f.id]: e.target.value })
                save.reset()
              }}
            />
          </div>
        )
      })}
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-5">
        <Button type="submit" disabled={!dirty || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
        {save.isSuccess && !dirty && <p role="status">Saved.</p>}
        <span className="text-muted">Version {saved.version}</span>
      </div>
      {save.error && (
        <div className="mt-3 flex flex-col items-start gap-2">
          <Problem error={save.error} />
          {conflict && (
            <Button
              type="button"
              variant="outline"
              onClick={async () => {
                const next = await reload()
                if (next) setDraft(fromProfile(next))
                save.reset()
              }}
            >
              Load the newest version
            </Button>
          )}
        </div>
      )}
    </form>
  )
}
