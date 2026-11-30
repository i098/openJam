import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/ui/icon'
import { cn } from '@/lib/cn'

/** A button that opens a small panel. Escape or a click outside closes it. */
export function Popover({
  label,
  title,
  className,
  children,
}: {
  label: ReactNode
  /** Set for an icon-only trigger: it names the button and drops the chevron. */
  title?: string
  className?: string
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !root.current?.contains(e.target as Node)
      )
        setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={title}
        title={title}
        className={cn(
          'inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md text-sm font-medium hover:bg-primary-soft',
          title ? 'relative w-7 justify-center' : 'border border-border bg-card px-2.5',
        )}
        onClick={() => setOpen(!open)}
      >
        {label}
        {!title && <Icon name="chevron" className={cn('size-3.5', open && 'rotate-180')} />}
      </button>
      {open && (
        <div
          className={cn(
            'absolute left-0 top-full z-30 mt-1 min-w-44 rounded-lg border border-border bg-card p-1 text-foreground shadow-popover max-sm:max-w-[calc(100vw-2rem)]',
            className,
          )}
        >
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

/** A popover of single-choice options, one of them always selected. */
export function ChoiceMenu<T extends string | number | undefined>({
  label,
  options,
  value,
  onChange,
}: {
  label: ReactNode
  options: { id: T; label: string }[]
  value: T
  onChange: (id: T) => void
}) {
  return (
    <Popover label={label}>
      {(close) => (
        <div role="menu">
          {options.map((option) => (
            <button
              key={String(option.id)}
              type="button"
              role="menuitemradio"
              aria-checked={option.id === value}
              className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-sm hover:bg-primary-soft"
              onClick={() => {
                onChange(option.id)
                close()
              }}
            >
              <span className="grid size-4 place-items-center">
                {option.id === value && <Icon name="check" />}
              </span>
              {option.label}
            </button>
          ))}
        </div>
      )}
    </Popover>
  )
}
