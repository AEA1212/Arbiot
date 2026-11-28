import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

export type ToastTone = 'info' | 'success' | 'error'

interface ToastItem {
  id: number
  text: string
  tone: ToastTone
}

interface ToastContextValue {
  notify: (text: string, tone?: ToastTone) => void
}

const ToastContext = createContext<ToastContextValue>({
  notify: () => {},
})

// eslint-disable-next-line react-refresh/only-export-components
export function useToast() {
  return useContext(ToastContext)
}

function announceToScreenReaders(text: string, setLiveText: (v: string) => void) {
  const doc = document as Document & { ariaNotify?: (message: string) => void }
  if (typeof doc.ariaNotify === 'function') {
    doc.ariaNotify(text)
    return
  }
  setLiveText('')
  window.requestAnimationFrame(() => setLiveText(text))
}

function ToastPopover({
  item,
  index,
  onDismiss,
}: {
  item: ToastItem
  index: number
  onDismiss: (id: number, wasFocused: boolean) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const popoverId = `arbio-toast-${item.id}`

  useEffect(() => {
    const el = ref.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null
    if (!el) return
    try {
      el.showPopover?.()
    } catch {
      /* already open or polyfill pending */
    }
    return () => {
      try {
        el.hidePopover?.()
      } catch {
        /* ignore */
      }
    }
  }, [])

  const icon =
    item.tone === 'error'
      ? 'bi-exclamation-octagon-fill'
      : item.tone === 'success'
        ? 'bi-check-circle-fill'
        : 'bi-info-circle-fill'

  const iconStyle =
    item.tone === 'error'
      ? { color: 'var(--ark-urgent)' }
      : item.tone === 'success'
        ? { color: 'var(--ark-ok)' }
        : { color: 'var(--ark-text-default)' }

  return (
    <div
      ref={ref}
      id={popoverId}
      className={`arbio-toast-item is-${item.tone}`}
      style={{ insetBlockEnd: `${1.25 + index * 4.85}rem` }}
      {...({ popover: 'manual' } as Record<string, string>)}
    >
      <div className="d-flex align-items-start gap-2 small">
        <i className={`bi ${icon} mt-1`} style={iconStyle} aria-hidden="true" />
        <span>{item.text}</span>
      </div>
      <button
        type="button"
        data-toast-dismiss={item.id}
        className="btn ark-btn ark-btn-sm ark-btn-outline"
        style={{ minHeight: '1.75rem', padding: '0.2rem 0.5rem' }}
        onClick={() => {
          const hadFocus = !!ref.current?.contains(document.activeElement)
          onDismiss(item.id, hadFocus)
        }}
        aria-label="Close notification"
        {...({ popovertarget: popoverId, popovertargetaction: 'hide' } as Record<string, string>)}
      >
        <i className="bi bi-x-lg" aria-hidden="true" />
      </button>
    </div>
  )
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const [liveText, setLiveText] = useState('')
  const nextId = useRef(1)
  const priorFocus = useRef<HTMLElement | null>(null)

  const notify = useCallback((text: string, tone: ToastTone = 'info') => {
    if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('.arbio-toast-region')) {
      priorFocus.current = document.activeElement
    }
    const id = nextId.current++
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }])
    announceToScreenReaders(text, setLiveText)
  }, [])

  const dismiss = useCallback((id: number, wasFocused: boolean) => {
    setToasts((prev) => {
      const remaining = prev.filter((t) => t.id !== id)
      if (wasFocused) {
        window.requestAnimationFrame(() => {
          const nextBtn = remaining.length
            ? document.querySelector<HTMLButtonElement>(`[data-toast-dismiss="${remaining[remaining.length - 1].id}"]`)
            : priorFocus.current
          nextBtn?.focus?.()
        })
      }
      return remaining
    })
  }, [])

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      <p className="visually-hidden">Screen reader announcements</p>
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveText}
      </div>
      <div role="region" aria-label="Notifications" className="arbio-toast-region">
        {toasts.map((item, index) => (
          <ToastPopover key={item.id} item={item} index={index} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  )
}
