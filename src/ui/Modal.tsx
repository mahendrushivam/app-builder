import { useEffect, useId, useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
import { createPortal } from 'react-dom'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export interface ModalProps {
  open: boolean
  title: ReactNode
  description?: ReactNode
  onClose: () => void
  children?: ReactNode
  footer?: ReactNode
  icon?: ReactNode
  tone?: 'default' | 'danger' | 'warning'
  /** Element to focus when the dialog opens (defaults to the first focusable). */
  initialFocusRef?: RefObject<HTMLElement | null>
  size?: 'sm' | 'md'
}

/**
 * Accessible dialog: rendered in a portal, aria-modal, labelled by its title,
 * traps Tab focus, closes on Esc or backdrop click, and returns focus to the
 * element that opened it.
 */
export default function Modal({
  open,
  title,
  description,
  onClose,
  children,
  footer,
  icon,
  tone = 'default',
  initialFocusRef,
  size = 'sm',
}: ModalProps) {
  const titleId = useId()
  const descriptionId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    if (!open) return
    const previouslyFocused = document.activeElement as HTMLElement | null
    const dialog = dialogRef.current
    const first = initialFocusRef?.current ?? dialog?.querySelector<HTMLElement>(FOCUSABLE)
    ;(first ?? dialog)?.focus()

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      if (e.key !== 'Tab' || !dialog) return
      const focusable = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)]
      if (focusable.length === 0) return
      const firstEl = focusable[0]
      const lastEl = focusable[focusable.length - 1]
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault()
        lastEl.focus()
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault()
        firstEl.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      previouslyFocused?.focus?.()
    }
  }, [open, initialFocusRef])

  if (!open) return null

  return createPortal(
    <div className="ui-modal-root">
      <div className="ui-modal-scrim" onClick={() => onCloseRef.current()} />
      <div
        ref={dialogRef}
        className={`ui-modal ui-modal-${size} ui-modal-${tone}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
      >
        <div className="ui-modal-header">
          {icon && <div className="ui-modal-icon" aria-hidden="true">{icon}</div>}
          <div>
            <h2 id={titleId} className="ui-modal-title">{title}</h2>
            {description && <p id={descriptionId} className="ui-modal-description">{description}</p>}
          </div>
        </div>
        {children && <div className="ui-modal-body">{children}</div>}
        {footer && <div className="ui-modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}
