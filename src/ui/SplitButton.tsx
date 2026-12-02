import type { ReactNode } from 'react'
import Menu from './Menu'
import type { MenuItem } from './Menu'

interface SplitButtonProps {
  label: ReactNode
  onClick: () => void
  menuItems: MenuItem[]
  menuLabel: string
  variant?: 'primary' | 'secondary'
  disabled?: boolean
  title?: string
}

/** A primary action plus a menu of related actions (e.g. Download ZIP ▾). */
export default function SplitButton({
  label,
  onClick,
  menuItems,
  menuLabel,
  variant = 'primary',
  disabled = false,
  title,
}: SplitButtonProps) {
  return (
    <div className="ui-split">
      <button type="button" className={`btn btn-${variant} ui-split-main`} onClick={onClick} disabled={disabled} title={title}>
        {label}
      </button>
      <Menu
        label="▾"
        ariaLabel={menuLabel}
        title={menuLabel}
        triggerClassName={`btn btn-${variant} ui-split-toggle`}
        items={menuItems.map((item) => ({ ...item, disabled: item.disabled || disabled }))}
      />
    </div>
  )
}
