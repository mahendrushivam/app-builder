import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Link } from 'react-router-dom'
import AppDetailPage from '../AppDetailPage'
import { installFakeApi, type FakeApi } from '../../test/fakeApi'
import { seedStoredSession } from '../../test/mockAuthApi'
import { renderRoutes } from '../../test/render'
import { PRELOAD_TIMEOUT_MS, preloadLazy } from '../../test/preloadLazy'
import * as download from '../../download'
import type { ConnectorDetail } from '../../api/types'

beforeAll(() => preloadLazy('codeEditor', 'downloadsPanel'), PRELOAD_TIMEOUT_MS)

let api: FakeApi
let connector: ConnectorDetail

function renderDetail(path?: string) {
  return renderRoutes(
    [
      { path: '/', element: <div>Dashboard</div> },
      { path: '/elsewhere', element: <div>Elsewhere page</div> },
      {
        path: '/connectors/:id',
        element: (
          <>
            <Link to="/elsewhere">Go elsewhere</Link>
            <AppDetailPage />
          </>
        ),
      },
    ],
    [path ?? `/connectors/${connector.id}`],
  )
}

async function rename(to: string) {
  const input = await screen.findByLabelText('Name')
  await userEvent.clear(input)
  await userEvent.type(input, to)
}

const lastPut = () => [...api.requests].reverse().find((r) => r.method === 'PUT')!

describe('AppDetailPage', () => {
  beforeEach(() => {
    localStorage.clear()
    api = installFakeApi(['alice', 'bob'])
    seedStoredSession('alice')
    connector = api.seed({
      name: 'Weather Feed',
      endpoint: 'https://example.com/weather',
      parameters: [
        { key: 'region', value: 'eu' },
        { key: 'api_key', type: 'secret', required: true, value: 'sk_live_1' },
      ],
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('redirects to the list when the connector does not exist', async () => {
    renderDetail('/connectors/00000000-0000-4000-8000-999999999999')
    expect(await screen.findByText('Dashboard')).toBeInTheDocument()
  })

  it('loads the connector: header, version, status, editor, secrets write-only', async () => {
    renderDetail()
    expect(await screen.findByRole('heading', { name: 'Weather Feed', level: 2 })).toBeInTheDocument()
    expect(screen.getByTitle('Current version')).toHaveTextContent('v1')
    expect(screen.getByText('Ready')).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toHaveValue('Weather Feed')
    const secret = screen.getByLabelText('Value of api_key')
    expect(secret).toHaveValue('')
    expect(secret).toHaveAttribute('placeholder', '•••••• saved: type to replace')
  })

  it('saves the draft with expectedVersion; untouched secrets are omitted (kept)', async () => {
    renderDetail()
    await rename('Weather Feed EU')
    expect(screen.getByText(/Unsaved changes \(1 field\)/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '⬇ Download ZIP' })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Saved as version 2')).toBeInTheDocument()
    expect(screen.getByText(/All changes saved/)).toBeInTheDocument()
    expect(screen.getByTitle('Current version')).toHaveTextContent('v2')

    const put = lastPut()
    expect(put.body).toMatchObject({ name: 'Weather Feed EU', connectorType: 'rest_api', expectedVersion: 1 })
    const secretParam = put.body.parameters.find((p: any) => p.key === 'api_key')
    expect(secretParam).not.toHaveProperty('value')
  })

  it('sends a typed replacement secret', async () => {
    renderDetail()
    await userEvent.type(await screen.findByLabelText('Value of api_key'), 'sk_new')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await screen.findByText(/All changes saved/)
    expect(lastPut().body.parameters.find((p: any) => p.key === 'api_key').value).toBe('sk_new')
  })

  it('saves with Ctrl+S', async () => {
    renderDetail()
    await rename('Shortcut Save')
    fireEvent.keyDown(window, { key: 's', ctrlKey: true })
    await waitFor(() => expect(api.connectors.get(connector.id)!.detail.name).toBe('Shortcut Save'))
  })

  it('refuses to save a blank name', async () => {
    renderDetail()
    await userEvent.clear(await screen.findByLabelText('Name'))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Give the connector a name before saving')).toBeInTheDocument()
    expect(api.requests.some((r) => r.method === 'PUT')).toBe(false)
  })

  it('discards the draft back to the loaded version', async () => {
    renderDetail()
    await rename('Throwaway')
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.getByLabelText('Name')).toHaveValue('Weather Feed')
  })

  it('shows a conflict when someone else saved first, then reloads their version', async () => {
    renderDetail()
    await rename('Alice edit')
    api.saveAs(connector.id, 'bob', { name: 'Bob edit' })
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent('Someone else saved version 2')
    expect(screen.getByLabelText('Name')).toHaveValue('Alice edit') // draft kept
    expect(api.connectors.get(connector.id)!.detail.name).toBe('Bob edit') // nothing overwritten

    await userEvent.click(within(banner).getByRole('button', { name: 'Reload latest' }))
    expect(await screen.findByRole('heading', { name: 'Bob edit', level: 2 })).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toHaveValue('Bob edit')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  describe('leaving with unsaved changes', () => {
    it('"Keep editing" stays with the draft intact', async () => {
      renderDetail()
      await rename('Half done')
      await userEvent.click(screen.getByRole('link', { name: 'Go elsewhere' }))
      const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' })
      await userEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }))
      expect(screen.getByLabelText('Name')).toHaveValue('Half done')
    })

    it('"Discard changes" leaves without saving', async () => {
      renderDetail()
      await rename('Half done')
      await userEvent.click(screen.getByRole('link', { name: 'Go elsewhere' }))
      await userEvent.click(await screen.findByRole('button', { name: 'Discard changes' }))
      expect(await screen.findByText('Elsewhere page')).toBeInTheDocument()
      expect(api.requests.some((r) => r.method === 'PUT')).toBe(false)
    })

    it('"Save and leave" saves, then navigates', async () => {
      renderDetail()
      await rename('Finished')
      await userEvent.click(screen.getByRole('link', { name: 'Go elsewhere' }))
      await userEvent.click(await screen.findByRole('button', { name: 'Save and leave' }))
      expect(await screen.findByText('Elsewhere page')).toBeInTheDocument()
      expect(api.connectors.get(connector.id)!.detail.name).toBe('Finished')
    })

    it('does not prompt when switching tabs', async () => {
      renderDetail()
      await rename('Draft')
      await userEvent.click(screen.getByRole('tab', { name: /Versions/ }))
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      await userEvent.click(screen.getByRole('tab', { name: 'Configuration' }))
      expect(screen.getByLabelText('Name')).toHaveValue('Draft')
    })
  })

  describe('versions tab', () => {
    it('lists versions and restores an old one as a new version', async () => {
      api.saveAs(connector.id, 'bob', { name: 'Renamed by Bob' })
      renderDetail(`/connectors/${connector.id}?tab=versions`)
      const v1 = (await screen.findByText('Created connector')).closest('tr') as HTMLElement
      expect(within(screen.getByText('Updated name').closest('tr')!).getByText('current')).toBeInTheDocument()

      await userEvent.click(within(v1).getByRole('button', { name: 'Restore version 1' }))
      const dialog = screen.getByRole('dialog', { name: 'Restore version 1?' })
      expect(dialog).toHaveTextContent('as a new version 3')
      await userEvent.click(within(dialog).getByRole('button', { name: 'Restore' }))

      expect(await screen.findByText('Restored version 1 as version 3')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Weather Feed', level: 2 })).toBeInTheDocument()
      expect(await screen.findByText('Restored version 1')).toBeInTheDocument()
    })

    it('shows archived versions with their download count, without a restore action', async () => {
      api.saveAs(connector.id, 'bob', { description: 'v2' })
      api.archive(connector.id, 1, 7)
      renderDetail(`/connectors/${connector.id}?tab=versions`)
      const v1 = (await screen.findByText('Created connector')).closest('tr') as HTMLElement
      expect(within(v1).getByText('Archived')).toBeInTheDocument()
      expect(within(v1).getByText('7')).toBeInTheDocument()
      expect(within(v1).queryByRole('button', { name: /Restore/ })).not.toBeInTheDocument()
    })

    it('blocks restoring while there are unsaved changes', async () => {
      api.saveAs(connector.id, 'bob', { description: 'v2' })
      renderDetail()
      await rename('Unsaved')
      await userEvent.click(screen.getByRole('tab', { name: /Versions/ }))
      expect(await screen.findByRole('button', { name: 'Restore version 1' })).toBeDisabled()
    })
  })

  it('shows the merged activity timeline', async () => {
    renderDetail()
    await userEvent.type(await screen.findByLabelText('Value of api_key'), 'rotated')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await screen.findByText(/All changes saved/)
    await userEvent.click(screen.getByRole('tab', { name: /Activity/ }))
    expect(await screen.findByText('Rotated secret "api_key"')).toBeInTheDocument()
    expect(screen.getByText('Created connector')).toBeInTheDocument()
  })

  describe('scripts (Milestone 4)', () => {
    it('adds a script and saves it with the connector as a new version', async () => {
      renderDetail(`/connectors/${connector.id}?tab=scripts`)
      await userEvent.click(await screen.findByRole('button', { name: 'Python script (.py)' }))
      expect(await screen.findByRole('textbox', { name: 'Code of fetch.py' })).toBeInTheDocument()
      expect(screen.getByText(/Unsaved changes \(1 field\)/)).toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
      expect(await screen.findByText('Saved as version 2')).toBeInTheDocument()
      const put = lastPut()
      expect(put.body.scripts).toEqual([
        expect.objectContaining({ filename: 'fetch.py', language: 'python', content: expect.stringContaining('os.environ') }),
      ])
      expect(screen.getByRole('tab', { name: /Scripts/ })).toHaveTextContent('1')
    })

    it('blocks saving while a script name is invalid, and says why', async () => {
      renderDetail(`/connectors/${connector.id}?tab=scripts`)
      await userEvent.click(await screen.findByRole('button', { name: 'Python script (.py)' }))
      const name = screen.getByLabelText('File name')
      await userEvent.clear(name)
      await userEvent.type(name, 'bad name.py')
      await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
      expect(await screen.findByText('Fix the script problems before saving')).toBeInTheDocument()
      expect(api.requests.some((r) => r.method === 'PUT')).toBe(false)
    })

    it('loads saved scripts and restores them with a version', async () => {
      const withScript = api.seed({
        name: 'Scripted',
        scripts: [{ filename: 'run.js', language: 'javascript', content: 'console.log(1)\n' }],
      })
      renderDetail(`/connectors/${withScript.id}?tab=scripts`)
      expect(await screen.findByRole('textbox', { name: 'Code of run.js' })).toHaveTextContent('console.log(1)')
    })
  })

  describe('downloads tab (Milestone 5)', () => {
    it('shows an empty state before the first download', async () => {
      renderDetail(`/connectors/${connector.id}?tab=downloads`)
      expect(await screen.findByRole('heading', { name: 'Not downloaded yet' })).toBeInTheDocument()
    })

    it('shows tiles, versions and recent downloads, and changes range', async () => {
      api.addDownloads(connector.id, [{ user: 'alice' }, { user: 'bob' }, { user: 'bob', format: 'json' }])
      api.saveAs(connector.id, 'bob', { description: 'v2' })
      api.addDownloads(connector.id, [{ user: 'alice', version: 2 }])
      renderDetail(`/connectors/${connector.id}?tab=downloads`)

      expect(await screen.findByText('Unique downloaders')).toBeInTheDocument()
      const tile = (label: string) =>
        screen.getAllByText(label).map((el) => el.closest('.stat-tile')).find(Boolean) as HTMLElement
      expect(within(tile('Downloads')).getByText('4')).toBeInTheDocument()
      expect(within(tile('Unique downloaders')).getByText('2')).toBeInTheDocument()
      expect(within(tile('On the current version')).getByText('25%')).toBeInTheDocument()
      expect(screen.getByText('ZIP: 3 · connector.json: 1')).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Recent downloads' })).toBeInTheDocument()

      await userEvent.click(screen.getByRole('radio', { name: '7 days' }))
      await waitFor(() => expect(api.requests.some((r) => r.path.includes('range=7d'))).toBe(true))
    })

    it('exports the raw download events as CSV', async () => {
      const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => {})
      api.addDownloads(connector.id, [{ user: 'alice' }])
      renderDetail(`/connectors/${connector.id}?tab=downloads`)
      await userEvent.click(await screen.findByRole('button', { name: '⬇ Export CSV' }))
      await waitFor(() => expect(save).toHaveBeenCalledWith(`downloads-${connector.id}.csv`, expect.anything()))
    })
  })

  describe('download (Milestone 4)', () => {
    it('previews the package, then downloads the ZIP and records it', async () => {
      const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => {})
      renderDetail()
      await userEvent.click(await screen.findByRole('button', { name: '⬇ Download ZIP' }))

      const dialog = await screen.findByRole('dialog', { name: 'Download Weather Feed' })
      expect(await within(dialog).findByText('connector.json')).toBeInTheDocument()
      expect(within(dialog).getByText('.env.example')).toBeInTheDocument()
      expect(within(dialog).getByText(/api_key appears in .env.example as an empty placeholder/)).toBeInTheDocument()

      await userEvent.click(within(dialog).getByRole('button', { name: /Download ZIP ·/ }))
      expect(await screen.findByText('Downloaded weather-feed-v1.zip')).toBeInTheDocument()
      expect(save).toHaveBeenCalledWith('weather-feed-v1.zip', expect.objectContaining({ size: expect.any(Number) }))
      expect(api.connectors.get(connector.id)!.downloads).toMatchObject([{ user: 'alice', version: 1, format: 'zip' }])
    })

    it('can leave README.md out of the package', async () => {
      renderDetail()
      await userEvent.click(await screen.findByRole('button', { name: '⬇ Download ZIP' }))
      const dialog = await screen.findByRole('dialog', { name: 'Download Weather Feed' })
      await within(dialog).findByText('README.md')
      await userEvent.click(within(dialog).getByLabelText('Include a generated README.md'))
      await waitFor(() => expect(within(dialog).queryByText('README.md')).not.toBeInTheDocument())
      expect(api.requests.some((r) => r.path.includes('package?readme=false'))).toBe(true)
    })

    it('warns before downloading a Draft connector', async () => {
      api.saveAs(connector.id, 'bob', { endpoint: '' })
      renderDetail()
      await userEvent.click(await screen.findByRole('button', { name: '⬇ Download ZIP' }))
      const dialog = await screen.findByRole('dialog', { name: 'Download Weather Feed' })
      expect(await within(dialog).findByText(/isn’t Ready/)).toBeInTheDocument()
      expect(within(dialog).getByText('The endpoint is missing or isn’t a full URL.')).toBeInTheDocument()
      expect(within(dialog).getByRole('button', { name: /Download anyway/ })).toBeInTheDocument()
    })

    it('exports connector.json from the split button menu', async () => {
      const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => {})
      renderDetail()
      await userEvent.click(await screen.findByRole('button', { name: 'More download options' }))
      await userEvent.click(screen.getByRole('menuitem', { name: /Export connector.json/ }))
      await waitFor(() => expect(save).toHaveBeenCalledWith('weather-feed-v1.connector.json', expect.objectContaining({ size: expect.any(Number) })))
      expect(api.connectors.get(connector.id)!.downloads[0].format).toBe('json')
    })
  })

  it('deletes after confirming, even with unsaved edits, and returns to the list', async () => {
    renderDetail()
    await rename('Unsaved edit')
    await userEvent.click(screen.getByRole('button', { name: 'More actions' }))
    await userEvent.click(screen.getByRole('menuitem', { name: /Delete connector/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete "Weather Feed"?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete connector' }))
    expect(await screen.findByText('Dashboard')).toBeInTheDocument()
    expect(screen.queryByText('Leave without saving?')).not.toBeInTheDocument()
    expect(api.connectors.get(connector.id)!.deleted).toBe(true)
  })
})
