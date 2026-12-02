import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AnalyticsPage from '../AnalyticsPage'
import { installFakeApi, type FakeApi } from '../../test/fakeApi'
import { seedStoredSession } from '../../test/mockAuthApi'
import { renderRoutes } from '../../test/render'

let api: FakeApi

const renderAnalytics = () => renderRoutes([{ path: '/', element: <AnalyticsPage /> }])

describe('AnalyticsPage', () => {
  beforeEach(() => {
    localStorage.clear()
    api = installFakeApi(['alice'])
    seedStoredSession('alice')
  })

  it('prompts to create a connector when the workspace has none', async () => {
    renderAnalytics()
    expect(await screen.findByText('Create at least one connector to see charts here.')).toBeInTheDocument()
  })

  it('computes stat tiles from the workspace dataset', async () => {
    api.seed({
      name: 'Weather',
      endpoint: 'https://example.com',
      parameters: [{ key: 'api_key', type: 'secret', required: true, value: 'x' }],
    })
    renderAnalytics()
    expect((await screen.findByText('Connectors created')).previousSibling).toHaveTextContent('1')
    expect(screen.getByText('Parameters configured').previousSibling).toHaveTextContent('1')
    expect(screen.getByText('Activity events logged').previousSibling).toHaveTextContent('1')
  })

  it('renders all ten chart cards once connectors exist', async () => {
    api.seed({ name: 'Weather' })
    renderAnalytics()
    const expectedTitles = [
      'Connectors by Type',
      'Cumulative Connectors Created',
      'Daily Activity Events',
      'Parameter Type Distribution',
      'Connector Completeness by Type',
      'Parameters vs Activity per Connector',
      'Most Active Users',
      'New Connectors per Day vs Cumulative Total',
      'Connectors by Parameter Count',
      'Connector Configuration Funnel',
    ]
    for (const title of expectedTitles) {
      expect(await screen.findByText(title)).toBeInTheDocument()
    }
  })

  it('exports an analytics report as JSON', async () => {
    const createObjectURL = vi.spyOn(URL, 'createObjectURL')
    api.seed({ name: 'Weather' })
    renderAnalytics()
    await userEvent.click(await screen.findByRole('button', { name: '⬇ Export Analytics Report' }))
    expect(createObjectURL).toHaveBeenCalled()
    expect(await screen.findByText('Downloaded analytics report')).toBeInTheDocument()
  })

  it('shows an error state with retry', async () => {
    api.failNext('/api/analytics', 500)
    renderAnalytics()
    expect(await screen.findByText('Couldn’t load analytics')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '↻ Try again' }))
    expect(await screen.findByText('Create at least one connector to see charts here.')).toBeInTheDocument()
  })

  describe('Downloads tab (Milestone 5)', () => {
    it('shows workspace tiles, top connectors and never-downloaded connectors', async () => {
      const top = api.seed({ name: 'Shopify Orders', endpoint: 'https://a.io' })
      api.seed({ name: 'Idle Hook', connectorType: 'webhook' })
      api.addDownloads(top.id, [{ user: 'alice' }, { user: 'alice' }])
      renderRoutes([{ path: '/', element: <AnalyticsPage /> }], ['/?tab=downloads'])

      expect(await screen.findByRole('tab', { name: 'Downloads' })).toHaveAttribute('aria-selected', 'true')
      const tile = (label: string) => screen.getByText(label).closest('.stat-tile') as HTMLElement
      expect(await screen.findByText('Total downloads')).toBeInTheDocument()
      expect(tile('Total downloads')).toHaveTextContent('2')
      expect(tile('Connectors downloaded')).toHaveTextContent('1 / 2')
      expect(screen.getByRole('link', { name: 'Shopify Orders' })).toHaveAttribute('href', `/connectors/${top.id}?tab=downloads`)
      const never = screen.getByRole('heading', { name: /Never downloaded/ }).closest('section') as HTMLElement
      expect(never).toHaveTextContent('Idle Hook')
    })

    it('switches between the configuration and downloads tabs', async () => {
      api.seed({ name: 'Weather' })
      renderAnalytics()
      await userEvent.click(await screen.findByRole('tab', { name: 'Downloads' }))
      expect(await screen.findByText('Downloads across the workspace')).toBeInTheDocument()
      await userEvent.click(screen.getByRole('tab', { name: 'Configuration' }))
      expect(await screen.findByText('Connectors created')).toBeInTheDocument()
    })
  })
})
