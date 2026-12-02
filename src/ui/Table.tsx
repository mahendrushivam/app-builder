import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

export interface TableColumn<T> {
  key: string
  header: string
  width?: string
  align?: 'left' | 'center' | 'right'
  render: (row: T) => ReactNode
  /** Set to false to always show this column and omit it from "Columns". */
  toggleable?: boolean
}

interface TableProps<T> {
  columns: TableColumn<T>[]
  rows: T[]
  rowKey: (row: T) => string
  emptyMessage?: ReactNode
  onRowClick?: (row: T) => void
  /** Enables per-column show/hide, persisted to localStorage under this key. */
  storageKey?: string
  /** Localized label for the column-visibility control. */
  columnsLabel?: string
  /** Below 720px, render each row as a stacked card (cells labelled by header). */
  mobileCards?: boolean
  /** Extra controls shown in the toolbar row, left of the Columns control. */
  toolbarExtra?: ReactNode
}

function storageKeyFor(storageKey: string): string {
  return `app-builder:table-columns:${storageKey}`
}

function loadHiddenColumns(storageKey: string): Set<string> {
  try {
    const raw = localStorage.getItem(storageKeyFor(storageKey))
    if (!raw) return new Set()
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? new Set(parsed) : new Set()
  } catch {
    return new Set()
  }
}

function saveHiddenColumns(storageKey: string, hidden: Set<string>): void {
  localStorage.setItem(storageKeyFor(storageKey), JSON.stringify([...hidden]))
}

export default function Table<T>({
  columns,
  rows,
  rowKey,
  emptyMessage = 'No data',
  onRowClick,
  storageKey,
  columnsLabel = 'Columns',
  mobileCards = false,
  toolbarExtra,
}: TableProps<T>) {
  const [hidden, setHidden] = useState<Set<string>>(() =>
    storageKey ? loadHiddenColumns(storageKey) : new Set(),
  )
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menuOpen) return
    function handleClickAway(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickAway)
    return () => document.removeEventListener('mousedown', handleClickAway)
  }, [menuOpen])

  function toggleColumn(key: string) {
    setHidden((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      if (storageKey) saveHiddenColumns(storageKey, next)
      return next
    })
  }

  const toggleableColumns = columns.filter((c) => c.toggleable !== false)
  const visibleColumns = columns.filter((c) => c.toggleable === false || !hidden.has(c.key))

  return (
    <div className="ui-table-wrap">
      {(storageKey || toolbarExtra) && (
        <div className="ui-table-toolbar" ref={menuRef}>
          {toolbarExtra && <div className="ui-table-toolbar-extra">{toolbarExtra}</div>}
          {storageKey && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setMenuOpen((open) => !open)}
            >
              ⚙ {columnsLabel}
            </button>
          )}
          {storageKey && menuOpen && (
            <div className="ui-table-columns-menu">
              {toggleableColumns.map((col) => (
                <label key={col.key} className="ui-table-columns-menu-item">
                  <input
                    type="checkbox"
                    checked={!hidden.has(col.key)}
                    onChange={() => toggleColumn(col.key)}
                  />
                  {col.header || col.key}
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="ui-table-scroll">
        <table className={`ui-table ${mobileCards ? 'ui-table-mobile-cards' : ''}`}>
          <thead>
            <tr>
              {visibleColumns.map((col) => (
                <th key={col.key} style={{ width: col.width, textAlign: col.align ?? 'left' }}>
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td className="ui-table-empty" colSpan={visibleColumns.length}>
                  {emptyMessage}
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr
                key={rowKey(row)}
                className={onRowClick ? 'ui-table-row-clickable' : ''}
                onClick={() => onRowClick?.(row)}
                // Clickable rows are keyboard-reachable; Enter only counts when
                // the row itself has focus (not a button/menu inside it).
                tabIndex={onRowClick ? 0 : undefined}
                onKeyDown={
                  onRowClick
                    ? (e) => {
                        if (e.key === 'Enter' && e.target === e.currentTarget) onRowClick(row)
                      }
                    : undefined
                }
              >
                {visibleColumns.map((col) => (
                  <td
                    key={col.key}
                    data-label={col.header || undefined}
                    style={{ textAlign: col.align ?? 'left' }}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
