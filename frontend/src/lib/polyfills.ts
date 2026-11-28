import { ensureTemporal } from './dates'

let initialized = false

/**
 * Conditionally load web platform polyfills only when native browser support is missing.
 */
export function initPolyfills(): void {
  if (initialized || typeof window === 'undefined') return
  initialized = true

  // Popover API (Baseline Newly Available 2025-01-27)
  if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
    void import('@oddbird/popover-polyfill')
  }

  // focusgroup (Limited availability — Chrome/Edge 150+)
  if (!Object.hasOwn(HTMLElement.prototype, 'focusGroup')) {
    void import('@microsoft/focusgroup-polyfill').then((mod) => {
      mod.polyfillBodyAndObserve?.()
    })
  }

  // Temporal API (Limited availability — Chrome/Edge 144+, Firefox 139+)
  void ensureTemporal()
}

/**
 * Progressive light-dismiss fallback for <dialog closedby="any"> where native closedBy is unavailable.
 * Requires both pointerdown and pointerup outside the dialog bounding rect so text-selection drags never dismiss.
 */
export function attachDialogLightDismiss(dialog: HTMLDialogElement): () => void {
  if ('closedBy' in HTMLDialogElement.prototype) {
    return () => {}
  }

  const isOutside = (e: PointerEvent) => {
    const r = dialog.getBoundingClientRect()
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
  }

  let pressedOutside = false
  const onDown = (e: PointerEvent) => {
    pressedOutside = isOutside(e)
  }
  const onUp = (e: PointerEvent) => {
    if (pressedOutside && isOutside(e) && dialog.open) {
      dialog.close('')
    }
    pressedOutside = false
  }

  dialog.addEventListener('pointerdown', onDown)
  dialog.addEventListener('pointerup', onUp)
  return () => {
    dialog.removeEventListener('pointerdown', onDown)
    dialog.removeEventListener('pointerup', onUp)
  }
}
