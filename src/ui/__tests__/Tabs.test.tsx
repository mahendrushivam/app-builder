import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import Tabs, { TabPanel } from '../Tabs'

function Harness() {
  const [active, setActive] = useState('one')
  return (
    <>
      <Tabs
        idPrefix="t"
        label="Sections"
        activeId={active}
        onChange={setActive}
        tabs={[
          { id: 'one', label: 'One' },
          { id: 'two', label: 'Two', count: 4 },
          { id: 'three', label: 'Three' },
        ]}
      />
      <TabPanel idPrefix="t" id={active}>
        Panel {active}
      </TabPanel>
    </>
  )
}

describe('Tabs', () => {
  it('renders an ARIA tablist with the selected tab linked to its panel', () => {
    render(<Harness />)
    expect(screen.getByRole('tablist', { name: 'Sections' })).toBeInTheDocument()
    const one = screen.getByRole('tab', { name: 'One' })
    expect(one).toHaveAttribute('aria-selected', 'true')
    expect(one).toHaveAttribute('tabindex', '0')
    expect(screen.getByRole('tab', { name: 'Two 4' })).toHaveAttribute('tabindex', '-1')
    expect(screen.getByRole('tabpanel', { name: 'One' })).toHaveTextContent('Panel one')
  })

  it('switches tabs on click', async () => {
    render(<Harness />)
    await userEvent.click(screen.getByRole('tab', { name: 'Two 4' }))
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Panel two')
  })

  it('moves with arrow keys, Home and End (wrapping)', async () => {
    render(<Harness />)
    screen.getByRole('tab', { name: 'One' }).focus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(screen.getByRole('tab', { name: 'Three' })).toHaveFocus()
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Panel three')
    await userEvent.keyboard('{Home}')
    expect(screen.getByRole('tab', { name: 'One' })).toHaveFocus()
    await userEvent.keyboard('{End}')
    expect(screen.getByRole('tab', { name: 'Three' })).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'One' })).toHaveFocus()
  })
})
