import { useSyncExternalStore } from 'react'

export type Theme = 'light' | 'dark' | 'system'

const KEY = 'theme'
const query = window.matchMedia('(prefers-color-scheme: dark)')
const listeners = new Set<() => void>()

function read(): Theme {
  const value = localStorage.getItem(KEY)
  return value === 'light' || value === 'dark' ? value : 'system'
}

/** Sets `html.dark` for the chosen theme. index.html runs the same rule before first paint. */
function apply() {
  const theme = read()
  document.documentElement.classList.toggle(
    'dark',
    theme === 'dark' || (theme === 'system' && query.matches),
  )
}

function emit() {
  apply()
  for (const listener of listeners) listener()
}

query.addEventListener('change', emit)
window.addEventListener('storage', emit)

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setTheme(theme: Theme) {
  if (theme === 'system') localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, theme)
  emit()
}

export const useTheme = () => useSyncExternalStore(subscribe, read)
