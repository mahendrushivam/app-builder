import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import SegmentedControl from '../SegmentedControl'
import SplitButton from '../SplitButton'
import Sparkline from '../Sparkline'
import StatTile from '../StatTile'

function Range() {
  const [value, setValue] = useState<'7d' | '30d' | '90d'>('30d')
  return (
    <SegmentedControl
      label="Time range"
      value={value}
      onChange={setValue}
      options={[
        { value: '7d', label: '7 days' },
        { value: '30d', label: '30 days' },
        { value: '90d', label: '90 days' },
      ]}
    />
  )
}

describe('SegmentedControl', () => {
  it('is a radio group with one checked option and arrow-key navigation', async () => {
    render(<Range />)
    expect(screen.getByRole('radiogroup', { name: 'Time range' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: '30 days' })).toHaveAttribute('aria-checked', 'true')
    screen.getByRole('radio', { name: '30 days' }).focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: '90 days' })).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByRole('radio', { name: '90 days' })).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: '7 days' })).toHaveAttribute('aria-checked', 'true')
  })
})

describe('SplitButton', () => {
  it('runs the main action, and offers related actions in a menu', async () => {
    const main = vi.fn()
    const other = vi.fn()
    render(
      <SplitButton
        label="Download ZIP"
        onClick={main}
        menuLabel="More download options"
        menuItems={[{ key: 'json', label: 'Export connector.json', onSelect: other }]}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Download ZIP' }))
    expect(main).toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'More download options' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Export connector.json' }))
    expect(other).toHaveBeenCalled()
  })

  it('disables both halves together', async () => {
    render(
      <SplitButton label="Download ZIP" onClick={vi.fn()} disabled menuLabel="More" menuItems={[{ key: 'a', label: 'A', onSelect: vi.fn() }]} />,
    )
    expect(screen.getByRole('button', { name: 'Download ZIP' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'More' }))
    expect(screen.getByRole('menuitem', { name: 'A' })).toBeDisabled()
  })
})

describe('Sparkline', () => {
  it('draws a line with a spoken summary', () => {
    render(<Sparkline values={[0, 2, 1, 4]} label="7 downloads in the last 30 days" />)
    const img = screen.getByRole('img', { name: '7 downloads in the last 30 days' })
    expect(img.querySelector('polyline')?.getAttribute('points')?.split(' ')).toHaveLength(4)
  })

  it('renders nothing for fewer than two points', () => {
    const { container } = render(<Sparkline values={[3]} label="x" />)
    expect(container).toBeEmptyDOMElement()
  })
})

describe('StatTile', () => {
  it('shows label, value and a toned detail line', () => {
    render(<StatTile label="Downloads" value={128} detail="▲ 18%" tone="up" />)
    expect(screen.getByText('Downloads')).toBeInTheDocument()
    expect(screen.getByText('128')).toBeInTheDocument()
    expect(screen.getByText('▲ 18%')).toHaveClass('stat-tile-up')
  })
})
