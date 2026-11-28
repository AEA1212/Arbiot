import { useEffect, useState } from 'react'

export type ResolvedTheme = 'light' | 'dark'
export type StoredScheme = 'light' | 'dark' | null

const STORAGE_KEY = 'color-scheme'

function readStoredScheme(): StoredScheme {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return v === 'light' || v === 'dark' ? v : null
  } catch {
    return null
  }
}

function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || !window.matchMedia) return 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

export function applyThemeToDom(stored: StoredScheme): ResolvedTheme {
  const metaContent = stored ?? 'light dark'
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')
  if (meta) meta.content = metaContent
  const resolved: ResolvedTheme = stored ?? getSystemTheme()
  document.documentElement.dataset.bsTheme = resolved
  return resolved
}

export function setColorScheme(next: StoredScheme): { stored: StoredScheme; rendered: ResolvedTheme } {
  try {
    if (next === null) localStorage.removeItem(STORAGE_KEY)
    else localStorage.setItem(STORAGE_KEY, next)
  } catch {
    /* storage blocked */
  }
  const rendered = applyThemeToDom(next)
  window.dispatchEvent(new CustomEvent('arbio:theme-change', { detail: { stored: next, rendered } }))
  return { stored: next, rendered }
}

export function useTheme(): {
  rendered: ResolvedTheme
  stored: StoredScheme
  system: ResolvedTheme
  setScheme: (next: StoredScheme) => void
} {
  const [stored, setStored] = useState<StoredScheme>(() => readStoredScheme())
  const [system, setSystem] = useState<ResolvedTheme>(() => getSystemTheme())
  const [rendered, setRendered] = useState<ResolvedTheme>(() => applyThemeToDom(readStoredScheme()))

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')

    // Per dark-mode-toggle: respond to OS theme changes without clearing a user-pinned override
    const onSystemChange = () => {
      const sys = getSystemTheme()
      const s = readStoredScheme()
      setSystem(sys)
      setStored(s)
      setRendered(applyThemeToDom(s))
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === STORAGE_KEY) {
        const s = readStoredScheme()
        setStored(s)
        setRendered(applyThemeToDom(s))
      }
    }

    const onLocal = () => {
      const s = readStoredScheme()
      setStored(s)
      setRendered(applyThemeToDom(s))
    }

    mq.addEventListener('change', onSystemChange)
    window.addEventListener('storage', onStorage)
    window.addEventListener('arbio:theme-change', onLocal)
    return () => {
      mq.removeEventListener('change', onSystemChange)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('arbio:theme-change', onLocal)
    }
  }, [])

  return {
    rendered,
    stored,
    system,
    setScheme: (next: StoredScheme) => {
      const res = setColorScheme(next)
      setStored(res.stored)
      setRendered(res.rendered)
    },
  }
}
