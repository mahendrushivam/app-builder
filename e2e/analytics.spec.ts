import { test, expect } from '@playwright/test'
import { createConnector, registerAndLogin, uniqueUsername } from './fixtures'

test('analytics page shows live stats, all ten charts, and exports a report', async ({ page }) => {
  await registerAndLogin(page, uniqueUsername('analytics'))

  // The create dialog applies the REST API preset (3 parameters) by default.
  await createConnector(page, { name: `Analytics ${Date.now()}` })

  await page.getByRole('link', { name: 'Analytics' }).click()
  await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible()

  // The workspace is shared by every E2E user, so assert non-empty live stats.
  await expect(page.locator('.stat-tile-value').first()).not.toHaveText('0')
  await expect(page.locator('.stat-tile-value').nth(1)).not.toHaveText('0')

  const chartTitles = [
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
  for (const title of chartTitles) {
    await expect(page.getByText(title, { exact: true })).toBeVisible()
  }

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '⬇ Export Analytics Report' }).click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('app-builder-analytics-report.json')
})
