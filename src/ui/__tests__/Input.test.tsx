import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Input, TextArea } from '../Input'

describe('Input', () => {
  it('renders a bare input without a label wrapper', () => {
    render(<Input placeholder="Name" value="" onChange={() => {}} />)
    expect(screen.getByPlaceholderText('Name')).toBeInTheDocument()
    expect(screen.queryByText('Name')).not.toBeInTheDocument()
  })

  it('associates a label with the input via htmlFor/id', () => {
    render(<Input id="app-name" label="App name" value="" onChange={() => {}} />)
    expect(screen.getByLabelText('App name')).toBeInTheDocument()
  })

  it('calls onChange as the user types', async () => {
    const onChange = vi.fn()
    render(<Input label="Name" value="" onChange={onChange} />)
    await userEvent.type(screen.getByLabelText('Name'), 'a')
    expect(onChange).toHaveBeenCalled()
  })
})

describe('Input messages', () => {
  it('links a hint via aria-describedby without adding it to the accessible name', () => {
    render(<Input label="Endpoint" hint="Required before Ready" value="" onChange={() => {}} />)
    const input = screen.getByRole('textbox', { name: 'Endpoint' })
    expect(input).toHaveAccessibleDescription('Required before Ready')
    expect(input).not.toHaveAttribute('aria-invalid')
  })

  it('marks an error as aria-invalid and describes the control with it', () => {
    render(<Input label="Endpoint" error="Enter a full URL" value="x" onChange={() => {}} />)
    const input = screen.getByRole('textbox', { name: 'Endpoint' })
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription('Enter a full URL')
  })

  it('keeps focus while typing clears an error (the input is never remounted)', async () => {
    function Required() {
      const [value, setValue] = useState('')
      return (
        <Input
          aria-label="Value"
          value={value}
          error={value ? undefined : 'Required'}
          onChange={(e) => setValue(e.target.value)}
        />
      )
    }
    render(<Required />)
    await userEvent.type(screen.getByLabelText('Value'), 'abc')
    const input = screen.getByLabelText('Value')
    expect(input).toHaveValue('abc')
    expect(input).toHaveFocus()
  })
})

describe('TextArea', () => {
  it('associates a label with the textarea via htmlFor/id', () => {
    render(<TextArea id="desc" label="Description" value="" onChange={() => {}} />)
    expect(screen.getByLabelText('Description').tagName).toBe('TEXTAREA')
  })
})
