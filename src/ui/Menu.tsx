import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'

const OFFSCREEN: CSSProperties = { top: -9999, left: -9999 }

export interface MenuItem {
  key: string
  label: ReactNode
  onSelect: () => void
  icon?: ReactNode
  danger?: boolean
  disabled?: boolean
}

interface MenuProps {
  /** Visible trigger content. */
  label: ReactNode
  /** Accessible name when the trigger is icon-only. */
  ariaLabel?: string
  items: MenuItem[]
  align?: 'left' | 'right'
  triggerClassName?: string
  title?: string
}

/**
 * Button + popup menu (WAI-ARIA menu button pattern): Enter/Space/ArrowDown
 * opens and focuses the first item, arrows move, Esc closes and refocuses
 * the trigger, clicking outside closes. Clicks don't bubble, so a menu can
 * live inside a clickable table row. The list is portalled with fixed
 * positioning so scroll containers (e.g. a table) can't clip it, and it
 * flips above the trigger when there's no room below.
 */
export default function Menu({
  label,
  ariaLabel,
  items,
  align = 'right',
  triggerClassName = 'btn btn-secondary',
  title,
}: MenuProps) {
  const [open, setOpen] = useState(false)
  const menuId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  // Measured off-screen first (still focusable, unlike visibility:hidden).
  const [position, setPosition] = useState<CSSProperties>(OFFSCREEN)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([])
  const enabled = items.map((item, i) => ({ item, i })).filter(({ item }) => !item.disabled)

  const firstEnabledIndex = items.findIndex((item) => !item.disabled)

  useEffect(() => {
    if (!open) return
    itemRefs.current[firstEnabledIndex]?.focus()
    function handleClickAway(e: MouseEvent) {
      const target = e.target as Node
      if (!rootRef.current?.contains(target) && !listRef.current?.contains(target)) setOpen(false)
    }
    // Re-anchor on scroll/resize (content reflowing under an open menu must
    // not close it); close only if the trigger itself leaves the viewport.
    function handleViewportChange() {
      const trigger = triggerRef.current?.getBoundingClientRect()
      if (!trigger || trigger.bottom < 0 || trigger.top > window.innerHeight) {
        setOpen(false)
        return
      }
      positionList()
    }
    document.addEventListener('mousedown', handleClickAway)
    window.addEventListener('resize', handleViewportChange)
    window.addEventListener('scroll', handleViewportChange, true)
    return () => {
      document.removeEventListener('mousedown', handleClickAway)
      window.removeEventListener('resize', handleViewportChange)
      window.removeEventListener('scroll', handleViewportChange, true)
    }
  }, [open, firstEnabledIndex])

  function positionList() {
    const trigger = triggerRef.current?.getBoundingClientRect()
    const list = listRef.current?.getBoundingClientRect()
    if (!trigger || !list) return
    const gap = 4
    const fitsBelow = trigger.bottom + gap + list.height <= window.innerHeight
    const top = fitsBelow ? trigger.bottom + gap : Math.max(gap, trigger.top - gap - list.height)
    const left =
      align === 'right'
        ? Math.max(gap, trigger.right - list.width)
        : Math.min(trigger.left, window.innerWidth - list.width - gap)
    setPosition((prev) => (prev.top === top && prev.left === left ? prev : { top, left }))
  }

  // Position the portalled list next to the trigger (before paint).
  useLayoutEffect(() => {
    if (!open) {
      setPosition(OFFSCREEN)
      return
    }
    positionList()
    // positionList only reads refs + align
    // (kept as a plain function so scroll/resize handlers can reuse it).
  }, [open, align])

  function close(refocus = true) {
    setOpen(false)
    if (refocus) triggerRef.current?.focus()
  }

  function moveFocus(delta: number) {
    const current = enabled.findIndex(({ i }) => itemRefs.current[i] === document.activeElement)
    const next = enabled[(current + delta + enabled.length) % enabled.length]
    if (next) itemRefs.current[next.i]?.focus()
  }

  function handleMenuKeyDown(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      moveFocus(1)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      moveFocus(-1)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
    } else if (e.key === 'Tab') {
      close(false)
    }
  }

  return (
    <div
      className={`ui-menu ui-menu-${align}`}
      ref={rootRef}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={ariaLabel}
        title={title}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault()
            setOpen(true)
          }
        }}
      >
        {label}
      </button>
      {open && createPortal(
        <div
          ref={listRef}
          className="ui-menu-list"
          role="menu"
          id={menuId}
          style={position}
          onKeyDown={handleMenuKeyDown}
        >
          {items.map((item, i) => (
            <button
              key={item.key}
              ref={(el) => {
                itemRefs.current[i] = el
              }}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={item.disabled}
              className={`ui-menu-item ${item.danger ? 'ui-menu-item-danger' : ''}`}
              onClick={() => {
                close(false)
                item.onSelect()
              }}
            >
              {item.icon && <span className="ui-menu-item-icon" aria-hidden="true">{item.icon}</span>}
              {item.label}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  )
}
