import { useEffect, useId, useRef } from 'react'
import { attachDialogLightDismiss } from '../lib/polyfills'

interface ConfirmDialogProps {
  open: boolean
  title: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/**
 * Native modal <dialog> following Modern Web Guidance `dialog` and styled to match Arbio's modal cards.
 */
export default function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = true,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descId = useId()

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    return attachDialogLightDismiss(dialog)
  }, [])

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close('')
    }
  }, [open])

  function handleClose() {
    const dialog = ref.current
    if (!dialog) return
    const choice = dialog.returnValue
    dialog.returnValue = ''
    if (choice === 'confirm') onConfirm()
    else onCancel()
  }

  return (
    <dialog
      ref={ref}
      className="arbio-dialog"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onClose={handleClose}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="arbio-dialog__body">
        <span className="ark-eyebrow mb-3">Confirmation</span>
        <h2 id={titleId} className="ark-t-display-24 fw-medium mb-2">
          {title}
        </h2>
        <p id={descId} className="mb-0 arbio-subtle">
          {description}
        </p>
      </div>
      <form method="dialog" className="arbio-dialog__footer">
        <button type="submit" value="cancel" autoFocus className="btn ark-btn ark-btn-outline">
          {cancelLabel}
        </button>
        <button
          type="submit"
          value="confirm"
          className={`btn ark-btn ${destructive ? 'ark-btn-danger' : 'ark-btn-primary'}`}
        >
          {confirmLabel}
        </button>
      </form>
    </dialog>
  )
}
