import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import Select from '../Select'

describe('Select', () => {
  it('renders options and reflects the selected value', () => {
    render(
      <Select label="Type" value="b" onChange={() => {}}>
        <option value="a">A</option>
        <option value="b">B</option>
      </Select>,
    )
    expect(screen.getByLabelText('Type')).toHaveValue('b')
  })

  it('calls onChange when a new option is selected', async () => {
    const onChange = vi.fn()
    render(
      <Select label="Type" value="a" onChange={onChange}>
        <option value="a">A</option>
        <option value="b">B</option>
      </Select>,
    )
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'b')
    expect(onChange).toHaveBeenCalled()
  })
})
