import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CreateConnectorDialog from '../CreateConnectorDialog'
import { installFakeApi, type FakeApi } from '../../test/fakeApi'
import { seedStoredSession } from '../../test/mockAuthApi'
import { renderRoutes } from '../../test/render'

let api: FakeApi

function renderDialog(onCreated = vi.fn(), onClose = vi.fn()) {
  renderRoutes([{ path: '/', element: <CreateConnectorDialog open onClose={onClose} onCreated={onCreated} /> }])
  return { onCreated, onClose, dialog: screen.getByRole('dialog', { name: 'New feed connector' }) }
}

describe('CreateConnectorDialog', () => {
  beforeEach(() => {
    localStorage.clear()
    api = installFakeApi(['alice'])
    seedStoredSession('alice')
  })

  it('focuses the name and requires it', async () => {
    const { dialog } = renderDialog()
    expect(within(dialog).getByLabelText('Name')).toHaveFocus()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create connector' }))
    expect(within(dialog).getByText('Give the connector a name')).toBeInTheDocument()
    expect(api.requests.some((r) => r.method === 'POST')).toBe(false)
  })

  it('offers connector types as a radio group with per-type presets and placeholders', async () => {
    const { dialog } = renderDialog()
    expect(within(dialog).getByRole('radio', { name: /REST API/ })).toBeChecked()
    expect(within(dialog).getByText('api_key', { exact: false })).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('radio', { name: /Webhook/ }))
    expect(within(dialog).getByLabelText('Endpoint / URL')).toHaveAttribute('placeholder', 'https://hooks.example.com/incoming')
    expect(within(dialog).getByText('signing_secret', { exact: false })).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('radio', { name: /Custom/ }))
    expect(within(dialog).queryByText(/Add recommended/)).not.toBeInTheDocument()
  })

  it('creates in one request (preset optional) and reports the new connector', async () => {
    const { dialog, onCreated } = renderDialog()
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Zendesk Tickets')
    await userEvent.type(within(dialog).getByLabelText('Endpoint / URL'), 'https://acme.zendesk.com')
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Add recommended/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create connector' }))

    await vi.waitFor(() => expect(onCreated).toHaveBeenCalled())
    const post = api.requests.find((r) => r.method === 'POST')!
    expect(post.body).toMatchObject({
      name: 'Zendesk Tickets',
      connectorType: 'rest_api',
      endpoint: 'https://acme.zendesk.com',
      applyPreset: false,
    })
    expect(onCreated.mock.calls[0][0]).toMatchObject({ name: 'Zendesk Tickets', currentVersion: 1 })
  })

  it('shows server errors inline and keeps the input', async () => {
    api.failNext('/api/connectors', 500)
    const { dialog, onCreated } = renderDialog()
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Flaky')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create connector' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Something went wrong on the server')
    expect(within(dialog).getByLabelText('Name')).toHaveValue('Flaky')
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('closes with Escape', async () => {
    const { onClose } = renderDialog()
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalled()
  })
})
