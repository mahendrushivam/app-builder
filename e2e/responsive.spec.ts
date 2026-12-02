import { test, expect } from '@playwright/test'
import { createConnector, registerAndLogin, uniqueUsername } from './fixtures'

test.use({ viewport: { width: 390, height: 844 } })

test('is usable on a 390px phone: collapsible nav, card list, no horizontal scroll', async ({ page }) => {
  await registerAndLogin(page, uniqueUsername('mobile'))

  // Nav collapses behind a menu button.
  const toggle = page.getByRole('button', { name: 'Menu' })
  await expect(toggle).toBeVisible()
  await expect(page.getByRole('link', { name: 'Analytics' })).toBeHidden()
  await toggle.click()
  await expect(page.getByRole('link', { name: 'Analytics' })).toBeVisible()
  await toggle.click()

  const name = `Phone Connector ${Date.now()}`
  await createConnector(page, { name })
  await toggle.click()
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Connectors' }).click()
  await expect(page).toHaveURL(/\/$/)
  await page.getByRole('searchbox', { name: 'Search connectors' }).fill(name)

  // Rows render as stacked cards with labelled cells.
  await expect(page.locator('.name-cell-title', { hasText: name })).toBeVisible()
  await expect(page.getByRole('columnheader', { name: 'Name' })).toBeHidden()

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(0)
})
