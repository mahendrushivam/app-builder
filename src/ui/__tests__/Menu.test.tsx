import { describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import Menu from '../Menu'

function renderMenu(onRowClick = vi.fn()) {
  const open = vi.fn()
  const remove = vi.fn()
  render(
    <div onClick={onRowClick}>
      <Menu
        label="⋯"
        ariaLabel="Row actions"
        items={[
          { key: 'open', label: 'Open', onSelect: open },
          { key: 'disabled', label: 'Unavailable', onSelect: vi.fn(), disabled: true },
          { key: 'delete', label: 'Delete', onSelect: remove, danger: true },
        ]}
      />
    </div>,
  )
  return { open, remove, onRowClick }
}

describe('Menu', () => {
  it('is a menu button that opens a menu and focuses the first item', async () => {
    renderMenu()
    const trigger = screen.getByRole('button', { name: 'Row actions' })
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(trigger)
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('menuitem', { name: 'Open' })).toHaveFocus()
  })

  it('moves with arrow keys, skipping disabled items, and wraps', async () => {
    renderMenu()
    await userEvent.click(screen.getByRole('button', { name: 'Row actions' }))
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitem', { name: 'Open' })).toHaveFocus()
    await userEvent.keyboard('{ArrowUp}')
    expect(screen.getByRole('menuitem', { name: 'Delete' })).toHaveFocus()
  })

  it('runs the selected item and closes without triggering a surrounding click handler', async () => {
    const { remove, onRowClick } = renderMenu()
    await userEvent.click(screen.getByRole('button', { name: 'Row actions' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))
    expect(remove).toHaveBeenCalledTimes(1)
    expect(onRowClick).not.toHaveBeenCalled()
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('closes on Escape and returns focus to the trigger', async () => {
    renderMenu()
    const trigger = screen.getByRole('button', { name: 'Row actions' })
    await userEvent.click(trigger)
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
  })

  it('closes when clicking outside', async () => {
    renderMenu()
    await userEvent.click(screen.getByRole('button', { name: 'Row actions' }))
    await userEvent.click(document.body)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('stays open when the page scrolls or reflows under it (re-anchors instead of closing)', async () => {
    renderMenu()
    await userEvent.click(screen.getByRole('button', { name: 'Row actions' }))
    // Re-anchoring updates the menu's position state, so flush it inside act().
    act(() => {
      window.dispatchEvent(new Event('scroll'))
      window.dispatchEvent(new Event('resize'))
    })
    expect(screen.getByRole('menu')).toBeInTheDocument()
  })
})
