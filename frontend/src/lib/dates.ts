interface PlainDateLike {
  add(duration: { days: number }): PlainDateLike
  toString(): string
}

interface TemporalNamespace {
  PlainDate: {
    from(iso: string): PlainDateLike
  }
}

function getGlobalTemporal(): TemporalNamespace | undefined {
  return (globalThis as unknown as { Temporal?: TemporalNamespace }).Temporal
}

let temporalLoadPromise: Promise<void> | null = null

export function ensureTemporal(): Promise<void> {
  if (typeof getGlobalTemporal() !== 'undefined') return Promise.resolve()
  if (!temporalLoadPromise) {
    temporalLoadPromise = import('temporal-polyfill')
      .then((mod) => {
        const g = globalThis as unknown as { Temporal?: unknown }
        if (typeof g.Temporal === 'undefined') {
          g.Temporal = mod.Temporal
          ;(Date.prototype as unknown as { toTemporalInstant?: unknown }).toTemporalInstant = mod.toTemporalInstant
        }
      })
      .catch(() => {
        /* fallback arithmetic remains active */
      })
  }
  return temporalLoadPromise
}

/**
 * Location-agnostic ISO calendar date addition (YYYY-MM-DD + N days).
 * Uses Temporal.PlainDate (native or conditionally polyfilled) with a UTC-pure fallback
 * so calendar dates never drift across user timezones or DST boundaries.
 */
export function addIsoDays(iso: string, days: number): string {
  const temporal = getGlobalTemporal()
  if (temporal) {
    return temporal.PlainDate.from(iso).add({ days }).toString()
  }
  const [y, m, d] = iso.split('-').map(Number)
  const utc = new Date(Date.UTC(y, m - 1, d + days))
  const yy = String(utc.getUTCFullYear()).padStart(4, '0')
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(utc.getUTCDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}
