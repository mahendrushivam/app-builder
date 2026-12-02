import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import DashboardPage from '../DashboardPage'
import { installFakeApi, type FakeApi } from '../../test/fakeApi'
import { seedStoredSession } from '../../test/mockAuthApi'
import { renderRoutes } from '../../test/render'
import * as download from '../../download'
import { LEGACY_APPS_KEY, MIGRATED_APPS_KEY } from '../../storage'

let api: FakeApi

function renderDashboard(path = '/') {
  return renderRoutes(
    [
      { path: '/', element: <DashboardPage /> },
      { path: '/connectors/:id', element: <div>Connector detail page</div> },
    ],
    [path],
  )
}

const rowOf = (name: string) => screen.getByText(name).closest('tr') as HTMLElement

describe('DashboardPage', () => {
  beforeEach(() => {
    localStorage.clear()
    api = installFakeApi(['alice', 'bob'])
    seedStoredSession('alice')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the empty-workspace state with both ways to get started', async () => {
    renderDashboard()
    expect(await screen.findByRole('heading', { name: 'Create your first feed connector' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '+ New connector' })).toHaveLength(2)
  })

  it('lists connectors from the API with status, reason, version and last editor', async () => {
    const shop = api.seed({ name: 'Shopify Orders', endpoint: 'https://api.shop.com' })
    api.seed({ name: 'Stripe Webhook', connectorType: 'webhook', endpoint: '' })
    api.saveAs(shop.id, 'bob', { description: 'EU' })
    renderDashboard()

    expect(await screen.findByText('2 connectors · Ready: 1 · Draft: 1')).toBeInTheDocument()
    const shopRow = rowOf('Shopify Orders')
    expect(within(shopRow).getByText('Ready')).toBeInTheDocument()
    expect(within(shopRow).getByText('v2')).toBeInTheDocument()
    expect(within(shopRow).getByText('by bob')).toBeInTheDocument()
    expect(within(rowOf('Stripe Webhook')).getByText('Endpoint missing or invalid')).toBeInTheDocument()
  })

  it('searches server-side (debounced) and keeps the term in the URL', async () => {
    api.seed({ name: 'Shopify Orders' })
    api.seed({ name: 'Tech News RSS', connectorType: 'rss_atom' })
    const { router } = renderDashboard()
    await screen.findByText('Shopify Orders')

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search connectors' }), 'shop')
    await waitFor(() => expect(screen.queryByText('Tech News RSS')).not.toBeInTheDocument())
    expect(router.state.location.search).toBe('?q=shop')
    expect(api.requests.some((r) => r.path.includes('search=shop'))).toBe(true)
  })

  it('filters by type chip and status, with counts per chip', async () => {
    api.seed({ name: 'Shopify Orders', endpoint: 'https://a.io' })
    api.seed({ name: 'Tech News RSS', connectorType: 'rss_atom', endpoint: 'https://b.io' })
    api.seed({ name: 'Draft Hook', connectorType: 'webhook' })
    renderDashboard()
    await screen.findByText('Shopify Orders')

    expect(screen.getByRole('button', { name: 'All 3' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'RSS / Atom 1' }))
    await waitFor(() => expect(screen.queryByText('Shopify Orders')).not.toBeInTheDocument())
    expect(screen.getByText('Tech News RSS')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'All 3' }))

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Filter by status' }), 'draft')
    await waitFor(() => expect(screen.queryByText('Shopify Orders')).not.toBeInTheDocument())
    expect(screen.getByText('Draft Hook')).toBeInTheDocument()
  })

  it('keeps filters visible and offers "Clear filters" when nothing matches', async () => {
    api.seed({ name: 'Shopify Orders' })
    renderDashboard('/?q=zzz')
    expect(await screen.findByText('No connectors match these filters')).toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: 'Search connectors' })).toHaveValue('zzz')
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(await screen.findByText('Shopify Orders')).toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: 'Search connectors' })).toHaveValue('')
  })

  it('paginates 20 per page', async () => {
    for (let i = 0; i < 23; i++) api.seed({ name: `Connector ${String(i).padStart(2, '0')}` })
    renderDashboard('/?sort=name_asc')
    expect(await screen.findByText('Showing 1–20 of 23')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Next →' }))
    expect(await screen.findByText('Showing 21–23 of 23')).toBeInTheDocument()
    expect(screen.getByText('Connector 22')).toBeInTheDocument()
  })

  it('creates a connector through the dialog and opens it', async () => {
    const { router } = renderDashboard()
    await userEvent.click((await screen.findAllByRole('button', { name: '+ New connector' }))[0])
    const dialog = screen.getByRole('dialog', { name: 'New feed connector' })
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Product Hunt')
    await userEvent.click(within(dialog).getByRole('radio', { name: /RSS \/ Atom/ }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create connector' }))

    expect(await screen.findByText('Connector detail page')).toBeInTheDocument()
    const [created] = api.connectors.values()
    expect(router.state.location.pathname).toBe(`/connectors/${created.detail.id}`)
    expect(created.detail).toMatchObject({ name: 'Product Hunt', connectorType: 'rss_atom' })
    expect(created.detail.parameters.map((p) => p.key)).toEqual(['feed_url', 'poll_interval_minutes'])
  })

  it('deletes a connector from the row menu after confirming', async () => {
    api.seed({ name: 'Doomed' })
    renderDashboard()
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Doomed' }))
    await userEvent.click(screen.getByRole('menuitem', { name: /Delete/ }))
    const dialog = screen.getByRole('dialog', { name: 'Delete "Doomed"?' })
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete connector' }))

    expect(await screen.findByText('Connector deleted')).toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: 'Create your first feed connector' })).toBeInTheDocument()
    expect(api.requests.some((r) => r.method === 'DELETE')).toBe(true)
  })

  it('exports every connector as JSON without secret values', async () => {
    const spy = vi.spyOn(download, 'downloadJSON').mockImplementation(() => {})
    api.seed({ name: 'Secretive', parameters: [{ key: 'token', type: 'secret', value: 'shh' }] })
    renderDashboard()
    await screen.findByText('Secretive')
    await userEvent.click(screen.getByRole('button', { name: /Import \/ Export/ }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Export all as JSON' }))
    await waitFor(() => expect(spy).toHaveBeenCalled())
    expect(JSON.stringify(spy.mock.calls[0][1])).not.toContain('shh')
  })

  it('imports a connector JSON file through the API', async () => {
    renderDashboard()
    await screen.findByRole('heading', { name: 'Create your first feed connector' })
    const file = new File([JSON.stringify([{ name: 'From File', connectorType: 'Webhook' }])], 'c.json', {
      type: 'application/json',
    })
    await userEvent.upload(screen.getByTestId('import-file'), file)
    expect(await screen.findByText('Imported 1 connector')).toBeInTheDocument()
    expect(await screen.findByText('From File')).toBeInTheDocument()
  })

  it('offers a one-time import of connectors stored in this browser', async () => {
    localStorage.setItem(
      LEGACY_APPS_KEY,
      JSON.stringify([{ id: 'legacy-1', name: 'Local Only', connectorType: 'Webhook', endpoint: '', parameters: [] }]),
    )
    renderDashboard()
    await userEvent.click(await screen.findByRole('button', { name: 'Import 1 connector' }))

    expect(await screen.findByText('Imported 1 connector.')).toBeInTheDocument()
    expect(await screen.findByText('Local Only')).toBeInTheDocument()
    expect(screen.queryByText(/saved only in this browser/)).not.toBeInTheDocument()
    expect(localStorage.getItem(LEGACY_APPS_KEY)).toBeNull()
    expect(localStorage.getItem(MIGRATED_APPS_KEY)).toContain('Local Only')
  })

  it('can postpone the browser import', async () => {
    localStorage.setItem(LEGACY_APPS_KEY, JSON.stringify([{ id: 'x', name: 'Local Only' }]))
    renderDashboard()
    await userEvent.click(await screen.findByRole('button', { name: 'Not now' }))
    expect(screen.queryByText(/saved only in this browser/)).not.toBeInTheDocument()
    expect(localStorage.getItem(LEGACY_APPS_KEY)).not.toBeNull()
  })

  it('shows an error state with retry when the API fails', async () => {
    api.failNext('/api/connectors', 500)
    renderDashboard()
    expect(await screen.findByText('Couldn’t load connectors')).toBeInTheDocument()
    api.seed({ name: 'Back Online' })
    await userEvent.click(screen.getByRole('button', { name: '↻ Try again' }))
    expect(await screen.findByText('Back Online')).toBeInTheDocument()
  })

  describe('downloads (Milestones 4 & 5)', () => {
    it('shows 30-day downloads with a sparkline, and "None yet" otherwise', async () => {
      const popular = api.seed({ name: 'Popular' })
      api.seed({ name: 'Quiet' })
      api.addDownloads(popular.id, [{ user: 'alice' }, { user: 'bob' }])
      renderDashboard()
      const row = (await screen.findByRole('cell', { name: 'Popular' })).closest('tr') as HTMLElement
      expect(within(row).getByRole('img', { name: '2 downloads in the last 30 days' })).toBeInTheDocument()
      expect(within(rowOf('Quiet')).getByText('None yet')).toBeInTheDocument()
    })

    it('downloads a ZIP straight from the row menu (recorded)', async () => {
      const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => {})
      const c = api.seed({ name: 'Quick' })
      renderDashboard()
      await userEvent.click(await screen.findByRole('button', { name: 'Actions for Quick' }))
      await userEvent.click(screen.getByRole('menuitem', { name: /Download ZIP/ }))
      await waitFor(() => expect(save).toHaveBeenCalledWith('quick-v1.zip', expect.anything()))
      expect(api.connectors.get(c.id)!.downloads).toHaveLength(1)
      expect(await screen.findByText('Downloaded quick-v1.zip')).toBeInTheDocument()
    })

    it('sorts by most downloaded', async () => {
      api.seed({ name: 'Sorted' })
      const { router } = renderDashboard()
      await screen.findByText('Sorted')
      await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Sort by' }), 'downloads_desc')
      expect(router.state.location.search).toBe('?sort=downloads_desc')
    })

    it('summarizes the workspace in a stat strip', async () => {
      const top = api.seed({ name: 'Top One' })
      api.seed({ name: 'Other' })
      api.addDownloads(top.id, [{ user: 'alice' }, { user: 'bob' }, { user: 'bob' }])
      renderDashboard()
      const strip = await screen.findByRole('group', { name: 'Workspace summary' })
      expect(within(strip).getByText('Top One')).toBeInTheDocument()
      expect(within(strip).getByText('3 downloads')).toBeInTheDocument()
      const tile = within(strip).getByText('Unique downloaders · 30 days').closest('.stat-tile') as HTMLElement
      expect(tile).toHaveTextContent('2')
    })
  })
})
