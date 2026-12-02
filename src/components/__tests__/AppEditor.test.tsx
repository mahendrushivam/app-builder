import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AppEditor from '../AppEditor'
import type { ConnectorDraft } from '../../lib/connectorChanges'
import type { ConnectorType } from '../../types'

const CONNECTOR_TYPES: ConnectorType[] = ['REST API', 'RSS / Atom', 'Webhook', 'CSV / File', 'Custom']

function makeDraft(overrides: Partial<ConnectorDraft> = {}): ConnectorDraft {
  return {
    name: 'My Connector',
    description: '',
    connectorType: 'REST API',
    endpoint: '',
    parameters: [],
    scripts: [],
    ...overrides,
  }
}

function Stateful({ initial = makeDraft() }: { initial?: ConnectorDraft }) {
  const [draft, setDraft] = useState(initial)
  return (
    <AppEditor
      draft={draft}
      connectorTypes={CONNECTOR_TYPES}
      onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
    />
  )
}

describe('AppEditor', () => {
  it('reports each edit as a patch to the draft', () => {
    const onChange = vi.fn()
    render(<AppEditor draft={makeDraft()} connectorTypes={CONNECTOR_TYPES} onChange={onChange} />)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New Name' } })
    expect(onChange).toHaveBeenCalledWith({ name: 'New Name' })
  })

  it('changes the connector type', async () => {
    const onChange = vi.fn()
    render(<AppEditor draft={makeDraft()} connectorTypes={CONNECTOR_TYPES} onChange={onChange} />)
    await userEvent.selectOptions(screen.getByLabelText('Connector Type'), 'Webhook')
    expect(onChange).toHaveBeenCalledWith({ connectorType: 'Webhook' })
  })

  it('hints that an empty endpoint is needed for Ready, and flags an invalid URL', async () => {
    render(<Stateful />)
    const endpoint = screen.getByLabelText('Feed Endpoint / URL')
    expect(screen.getByText('Required before this connector is Ready')).toBeInTheDocument()

    await userEvent.type(endpoint, 'example.com/feed')
    expect(endpoint).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(/Enter a full URL/)).toBeInTheDocument()

    await userEvent.clear(endpoint)
    await userEvent.type(endpoint, 'https://example.com/feed')
    expect(endpoint).not.toHaveAttribute('aria-invalid')
  })

  it("renders the parameter editor for the draft's parameters", () => {
    render(
      <Stateful
        initial={makeDraft({
          parameters: [{ id: 'p1', key: 'api_key', value: 'x', type: 'secret', required: true }],
        })}
      />,
    )
    expect(screen.getByDisplayValue('api_key')).toBeInTheDocument()
  })
})
