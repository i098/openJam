// Shared brand pieces: the brand initial mark and the pinned competitor list editor.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Icon } from '@/components/ui/icon'
import { Input } from '@/components/ui/input'
import { Card, Loading, Problem } from '@/components/ui/kit'
import { api } from '@/lib/api'
import type { components } from '@/lib/api-types'
import { cn } from '@/lib/cn'

type CompetitorList = components['schemas']['CompetitorList']

export function BrandMark({ name, owned }: { name: string; owned: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'grid size-5 shrink-0 place-items-center rounded-full border border-border text-[10px] uppercase',
        owned && 'border-primary bg-primary text-primary-foreground',
      )}
    >
      {name.slice(0, 1)}
    </span>
  )
}

export function CompetitorEditor({ projectId }: { projectId: string }) {
  const client = useQueryClient()
  const key = ['competitors', projectId]
  const list = useQuery({
    queryKey: key,
    queryFn: () => api<CompetitorList>(`/v1/brand/competitors?projectId=${projectId}`),
  })
  const [added, setAdded] = useState('')
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null)
  const change = useMutation({
    mutationFn: (request: { path: string; init: RequestInit }) =>
      api<CompetitorList>(
        `/v1/brand/competitors${request.path}?projectId=${projectId}`,
        request.init,
      ),
    onSuccess: (data) => {
      client.setQueryData(key, data)
      client.invalidateQueries({ queryKey: ['overview', projectId] })
      setAdded('')
      setRenaming(null)
    },
  })
  const at = (name: string) => `/${encodeURIComponent(name)}`

  return (
    <Card title="Tracked competitors">
      {list.isPending && <Loading />}
      {list.error && <Problem error={list.error} />}
      <ul className="flex flex-col">
        {list.data?.competitors.map((c) => (
          <li
            key={c.name}
            className="flex flex-wrap items-center gap-2 border-t border-border py-2 first:border-t-0"
          >
            {renaming?.from === c.name ? (
              <form
                className="flex flex-1 flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault()
                  change.mutate({
                    path: at(c.name),
                    init: { method: 'PATCH', body: JSON.stringify({ name: renaming.to }) },
                  })
                }}
              >
                <Input
                  aria-label={`New name for ${c.name}`}
                  className="max-w-64"
                  value={renaming.to}
                  onChange={(e) => setRenaming({ from: c.name, to: e.target.value })}
                  autoFocus
                />
                <Button size="sm" type="submit" disabled={change.isPending || !renaming.to.trim()}>
                  Save
                </Button>
                <Button size="sm" variant="ghost" type="button" onClick={() => setRenaming(null)}>
                  Cancel
                </Button>
              </form>
            ) : (
              <>
                <BrandMark name={c.name} owned={false} />
                <span className="min-w-0 flex-1 truncate font-medium">{c.name}</span>
                {c.domain && <span className="text-muted">{c.domain}</span>}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setRenaming({ from: c.name, to: c.name })}
                >
                  Rename
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove ${c.name}`}
                  disabled={change.isPending}
                  onClick={() => change.mutate({ path: at(c.name), init: { method: 'DELETE' } })}
                >
                  <Icon name="close" />
                </Button>
              </>
            )}
          </li>
        ))}
        {list.data?.competitors.length === 0 && <li className="py-2">No competitors yet.</li>}
      </ul>
      <form
        className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3"
        onSubmit={(e) => {
          e.preventDefault()
          change.mutate({
            path: '',
            init: { method: 'POST', body: JSON.stringify({ competitors: [added] }) },
          })
        }}
      >
        <Input
          aria-label="Competitor name"
          placeholder="Competitor name"
          className="max-w-64"
          value={added}
          onChange={(e) => setAdded(e.target.value)}
        />
        <Button size="sm" type="submit" disabled={change.isPending || !added.trim()}>
          <Icon name="plus" />
          Add competitor
        </Button>
      </form>
      {change.error && (
        <div className="mt-3">
          <Problem error={change.error} />
        </div>
      )}
    </Card>
  )
}
