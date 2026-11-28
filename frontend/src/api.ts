import { useCallback, useEffect, useRef, useState } from 'react'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function api<T = unknown>(
  path: string,
  opts: { method?: string; body?: unknown; token?: string; signal?: AbortSignal } = {},
): Promise<T> {
  // the server uses this to recognise a stale cached frontend and tell the browser to drop its cache
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-fixdesk-ui': '2' }
  if (opts.token) headers.authorization = `Bearer ${opts.token}`
  const res = await fetch(path, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  })
  if (!res.ok) {
    let msg = res.statusText
    try {
      const j = await res.json()
      msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail ?? j)
    } catch { /* not json */ }
    throw new ApiError(res.status, msg)
  }
  return res.json()
}

/**
 * Poll a GET endpoint with AbortController race protection and tab-visibility awareness.
 * Returns [data, reload, error].
 */
export function usePoll<T>(
  path: string | null,
  intervalMs = 2500,
  token?: string,
  /** keep polling while the tab is hidden (e.g. alerts that should still make a sound) */
  pollHidden = false,
): [T | undefined, () => void, string | undefined] {
  const [data, setData] = useState<T>()
  const [error, setError] = useState<string>()
  const alive = useRef(true)
  const inFlight = useRef<AbortController | null>(null)

  const load = useCallback(() => {
    if (!path) return
    inFlight.current?.abort()
    const controller = new AbortController()
    inFlight.current = controller

    api<T>(path, { token, signal: controller.signal })
      .then((d) => {
        if (alive.current && !controller.signal.aborted) {
          setData(d)
          setError(undefined)
        }
      })
      .catch((e: unknown) => {
        if (e instanceof Error && e.name === 'AbortError') return
        if (alive.current) {
          setError(e instanceof Error ? e.message : String(e))
        }
      })
  }, [path, token])

  useEffect(() => {
    alive.current = true
    setData(undefined)
    load()

    const tick = () => {
      if (pollHidden || !document.hidden) load()
    }
    const onVisibility = () => {
      if (!document.hidden) load()
    }

    const id = window.setInterval(tick, intervalMs)
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      alive.current = false
      inFlight.current?.abort()
      inFlight.current = null
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [load, intervalMs, pollHidden])

  return [data, load, error]
}

export const ACTOR_KEY = 'arbio.actor'
export function getActor(): string {
  try { return localStorage.getItem(ACTOR_KEY) || 'Team member' } catch { return 'Team member' }
}
export function setActorName(name: string) {
  try { localStorage.setItem(ACTOR_KEY, name) } catch { /* storage blocked */ }
}

export const TEAM_SHORT: Record<string, string> = {
  guest_comm_de_at: 'Guest Comm',
  property_management_de: 'PM Berlin',
  property_management_at: 'PM Wien',
  guest_experience: 'Guest Exp',
  central_ops: 'Central Ops',
  finops: 'FinOps',
  cleaning_partner: 'Cleaning partner',
  technician: 'Technician',
}
