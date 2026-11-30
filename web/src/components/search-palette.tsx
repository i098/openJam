// Cmd/Ctrl+K palette: one search over pages, prompts and content of the current project.

import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { type KeyboardEvent, useEffect, useState } from 'react'
import { Icon } from '@/components/ui/icon'
import { api } from '@/lib/api'
import type { components } from '@/lib/api-types'
import type { Prompts } from '@/lib/views'

type ContentList = components['schemas']['ContentList']
export type Hit = { id: string; group: string; label: string; go: () => void }

/** Case-insensitive match on every word of the query, in any order. */
export const matches = (label: string, query: string) =>
  query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => label.toLowerCase().includes(word))

export function SearchPalette({ projectId }: { projectId?: string }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const navigate = useNavigate()

  useEffect(() => {
    function onKeyDown(e: globalThis.KeyboardEvent) {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  const prompts = useQuery({
    queryKey: ['prompts', 'tracked'],
    queryFn: () => api<Prompts>('/v1/prompts?list=tracked&limit=200'),
    enabled: open && !!projectId,
  })
  const content = useQuery({
    queryKey: ['content-list'],
    queryFn: () => api<ContentList>('/v1/content?limit=100'),
    enabled: open && !!projectId,
  })

  const close = () => {
    setOpen(false)
    setQuery('')
    setActive(0)
  }
  const settings = (page: string) => () =>
    navigate({ to: '.', search: (prev) => ({ ...prev, settings: true, page }) as never })
  const pages: Hit[] = [
    ...(projectId
      ? [
          {
            label: 'Analytics',
            go: () => navigate({ to: '/p/$projectId', params: { projectId } }),
          },
          {
            label: 'Content plan',
            go: () => navigate({ to: '/p/$projectId/plan', params: { projectId } }),
          },
          {
            label: 'Delivery',
            go: () => navigate({ to: '/p/$projectId/delivery', params: { projectId } }),
          },
        ]
      : []),
    { label: 'Set up a project', go: () => navigate({ to: '/start' }) },
    { label: 'Settings: Integrations', go: settings('integrations') },
    { label: 'Settings: Usage', go: settings('usage') },
    { label: 'Settings: Account', go: settings('account') },
  ].map((h) => ({ ...h, id: h.label, group: 'Pages' }))
  const all: Hit[] = [
    ...pages,
    ...(prompts.data?.prompts ?? []).map((p) => ({
      id: p.id,
      group: 'Prompts',
      label: p.text,
      go: () =>
        projectId &&
        navigate({ to: '/p/$projectId/prompts/$promptId', params: { projectId, promptId: p.id } }),
    })),
    ...(content.data?.content ?? []).map((c) => ({
      id: c.id,
      group: 'Content',
      label: c.currentRevision.title,
      go: () =>
        projectId &&
        navigate({
          to: '/p/$projectId/content/$contentId',
          params: { projectId, contentId: c.id },
        }),
    })),
  ]
  const hits = all.filter((h) => matches(h.label, query)).slice(0, 30)

  function pick(hit: Hit | undefined) {
    if (!hit) return
    close()
    hit.go()
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === 'Escape') close()
    else if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, hits.length - 1))
    else if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0))
    else if (e.key === 'Enter') pick(hits[active])
    else return
    e.preventDefault()
  }

  return (
    <>
      <button
        type="button"
        aria-label="Search"
        className="flex h-7 items-center gap-2 rounded-md border border-border bg-card px-2 text-muted hover:bg-primary-soft"
        onClick={() => setOpen(true)}
      >
        <Icon name="search" />
        <span className="max-sm:hidden">Search</span>
        <kbd className="font-mono text-[11px] max-sm:hidden">⌘K</kbd>
      </button>
      {open && (
        <div className="fixed inset-0 z-50 px-3 pt-[12vh]">
          <button
            type="button"
            aria-label="Close search"
            tabIndex={-1}
            className="absolute inset-0 cursor-default bg-foreground/40"
            onClick={close}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Search"
            className="relative mx-auto max-w-xl overflow-hidden rounded-lg border border-border bg-card shadow-popover"
          >
            <div className="flex items-center gap-2 border-b border-border px-3">
              <Icon name="search" className="text-muted" />
              <input
                // biome-ignore lint/a11y/noAutofocus: the palette exists to be typed into
                autoFocus
                aria-label="Search"
                placeholder="Search pages, prompts and content…"
                className="h-11 w-full bg-transparent outline-none"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setActive(0)
                }}
                onKeyDown={onKeyDown}
              />
            </div>
            <div className="max-h-[50vh] overflow-y-auto p-1">
              {hits.length === 0 && <p className="px-2.5 py-6 text-center text-muted">No match.</p>}
              {hits.map((hit, i) => (
                <button
                  key={hit.id}
                  type="button"
                  tabIndex={-1}
                  aria-current={i === active || undefined}
                  className="flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left aria-[current=true]:bg-primary-soft"
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(hit)}
                >
                  <span className="label-mono w-16 shrink-0">{hit.group}</span>
                  <span className="truncate">{hit.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  )
}
