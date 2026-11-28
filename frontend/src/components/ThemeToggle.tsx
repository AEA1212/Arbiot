import { useTheme } from '../lib/theme'
import type { StoredScheme } from '../lib/theme'

const OPTIONS: { key: StoredScheme; label: string; icon: string }[] = [
  { key: 'light', label: 'Light theme', icon: 'bi-sun' },
  { key: null, label: 'System theme', icon: 'bi-display' },
  { key: 'dark', label: 'Dark theme', icon: 'bi-moon' },
]

/**
 * Official Arbio 3-state theme selector pill (Light / System / Dark),
 * modeled directly on Arbio's `.ark-preferences` app bar control.
 */
export default function ThemeToggle() {
  const { stored, system, setScheme } = useTheme()

  return (
    <div className="ark-preferences" role="group" aria-label="Color theme">
      {OPTIONS.map((opt) => {
        const active = stored === opt.key
        const title = opt.key === null ? `System (currently ${system})` : opt.label
        return (
          <button
            key={opt.key ?? 'system'}
            type="button"
            className="ark-preferences__option"
            aria-pressed={active}
            aria-label={title}
            title={title}
            onClick={() => setScheme(opt.key)}
          >
            <i className={`bi ${opt.icon}`} aria-hidden="true" />
          </button>
        )
      })}
    </div>
  )
}
