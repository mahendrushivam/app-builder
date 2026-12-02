import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ParameterEditor from '../ParameterEditor'
import type { Parameter } from '../../types'

const param = (overrides: Partial<Parameter>): Parameter => ({
  id: crypto.randomUUID(),
  key: 'k',
  value: '',
  type: 'string',
  required: false,
  ...overrides,
})

// Controlled component: this wrapper stores edits like the detail page's draft.
function Stateful({ initial }: { initial: Parameter[] }) {
  const [parameters, setParameters] = useState(initial)
  return <ParameterEditor parameters={parameters} connectorType="REST API" onChange={setParameters} />
}

describe('ParameterEditor', () => {
  it('shows a placeholder message when there are no parameters', () => {
    render(<ParameterEditor parameters={[]} connectorType="REST API" onChange={vi.fn()} />)
    expect(screen.getByText(/No parameters yet/)).toBeInTheDocument()
  })

  it('adds a blank parameter', async () => {
    const onChange = vi.fn()
    render(<ParameterEditor parameters={[]} connectorType="REST API" onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: '+ Add Parameter' }))
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({ key: '', value: '', type: 'string', required: false }),
    ])
  })

  it('removes a parameter by its accessible name', async () => {
    const onChange = vi.fn()
    render(
      <ParameterEditor
        parameters={[param({ id: 'p1', key: 'api_key' })]}
        connectorType="REST API"
        onChange={onChange}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Remove parameter api_key' }))
    expect(onChange).toHaveBeenCalledWith([])
  })

  it('edits key, value, type and required through labelled controls', async () => {
    render(<Stateful initial={[param({ key: 'region' })]} />)
    await userEvent.type(screen.getByLabelText('Value of region'), 'eu')
    await userEvent.selectOptions(screen.getByLabelText('Type of region'), 'number')
    await userEvent.click(screen.getByLabelText('region is required'))
    expect(screen.getByLabelText('Value of region')).toHaveValue('eu')
    expect(screen.getByLabelText('Type of region')).toHaveValue('number')
    expect(screen.getByLabelText('region is required')).toBeChecked()
  })

  it('renders secret values as password fields', () => {
    render(<Stateful initial={[param({ key: 'api_key', type: 'secret', value: 'x' })]} />)
    expect(screen.getByLabelText('Value of api_key')).toHaveAttribute('type', 'password')
  })

  it('flags a required parameter without a value, and clears the flag once filled', async () => {
    render(<Stateful initial={[param({ key: 'api_key', required: true })]} />)
    const value = screen.getByLabelText('Value of api_key')
    expect(value).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(/Required: needs a value/)).toBeInTheDocument()
    await userEvent.type(value, 'abc')
    expect(value).not.toHaveAttribute('aria-invalid')
  })

  it('flags keys that collide as .env names', () => {
    render(<Stateful initial={[param({ key: 'api-key' }), param({ key: 'API_KEY' })]} />)
    expect(screen.getAllByText('Same .env name as another key (API_KEY)')).toHaveLength(2)
  })

  it('renders an accessible drag handle for each parameter row', () => {
    render(<Stateful initial={[param({ key: 'a' }), param({ key: 'b' })]} />)
    expect(screen.getAllByTitle('Drag to reorder')).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Reorder parameter a' })).toBeInTheDocument()
  })

  describe('presets', () => {
    it('hides the preset button for a connector type with no presets', () => {
      render(<ParameterEditor parameters={[]} connectorType="Custom" onChange={vi.fn()} />)
      expect(screen.queryByRole('button', { name: /Apply .* Preset/ })).not.toBeInTheDocument()
    })

    it('applies a connector type preset, adding only parameters not already present', async () => {
      const onChange = vi.fn()
      render(
        <ParameterEditor
          parameters={[param({ key: 'base_url', value: 'https://x', required: true })]}
          connectorType="REST API"
          onChange={onChange}
        />,
      )
      await userEvent.click(screen.getByRole('button', { name: '✨ Apply REST API Preset' }))
      const keys = (onChange.mock.calls[0][0] as Parameter[]).map((p) => p.key)
      expect(keys).toEqual(['base_url', 'api_key', 'timeout_ms'])
    })

    it('disables the preset button once every preset parameter is already present', () => {
      render(
        <ParameterEditor
          parameters={[param({ key: 'base_url' }), param({ key: 'api_key' }), param({ key: 'timeout_ms' })]}
          connectorType="REST API"
          onChange={vi.fn()}
        />,
      )
      expect(screen.getByRole('button', { name: '✨ Apply REST API Preset' })).toBeDisabled()
    })
  })
})
