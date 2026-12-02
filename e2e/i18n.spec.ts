import { test, expect } from '@playwright/test'
import { registerAndLogin, uniqueUsername } from './fixtures'

test('switches the whole app to Spanish via the navbar language selector', async ({ page }) => {
  await registerAndLogin(page, uniqueUsername('i18n'))

  await page.getByLabel('Language').selectOption('es')

  await expect(page.getByRole('link', { name: 'Conectores' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Analítica' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Conectores de feed' })).toBeVisible()
  await expect(page.getByRole('button', { name: '+ Nuevo conector' }).first()).toBeVisible()

  // The choice persists across a reload.
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Conectores de feed' })).toBeVisible()
})
