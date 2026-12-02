import { test, expect } from '@playwright/test'
import { DEFAULT_PASSWORD, registerAndLogin, uniqueUsername } from './fixtures'

test.describe('Authentication (real backend)', () => {
  test('registers a new account and reaches the dashboard', async ({ page }) => {
    const username = uniqueUsername('register')
    await registerAndLogin(page, username)

    await expect(page.getByRole('heading', { name: 'Feed connectors' })).toBeVisible()
    await expect(page.getByText(`Signed in as ${username}`)).toBeVisible()
  })

  test('logs out and back in with the same credentials', async ({ page }) => {
    const username = uniqueUsername('relogin')
    await registerAndLogin(page, username)

    await page.getByRole('button', { name: 'Log out' }).click()
    await expect(page).toHaveURL(/\/login/)

    await page.getByLabel('Username').fill(username)
    await page.getByLabel('Password').fill(DEFAULT_PASSWORD)
    await page.getByRole('button', { name: 'Log in' }).click()

    await expect(page.getByRole('heading', { name: 'Feed connectors' })).toBeVisible()
  })

  test('shows a localized error for the wrong password', async ({ page }) => {
    const username = uniqueUsername('badpass')
    await registerAndLogin(page, username)
    await page.getByRole('button', { name: 'Log out' }).click()

    await page.getByLabel('Username').fill(username)
    await page.getByLabel('Password').fill('totally-wrong-password')
    await page.getByRole('button', { name: 'Log in' }).click()

    await expect(page.getByText('Invalid username or password.')).toBeVisible()
  })

  test('rejects registering an already-taken username', async ({ page }) => {
    const username = uniqueUsername('dup')
    await registerAndLogin(page, username)
    await page.getByRole('button', { name: 'Log out' }).click()

    await page.getByText("Don't have an account? Sign up").click()
    await page.getByLabel('Username').fill(username)
    await page.getByLabel('Password').fill(DEFAULT_PASSWORD)
    await page.getByRole('button', { name: 'Create account' }).click()

    await expect(page.getByText('That username is already taken.')).toBeVisible()
  })

  test('persists the session across a page reload', async ({ page }) => {
    const username = uniqueUsername('reload')
    await registerAndLogin(page, username)

    await page.reload()

    await expect(page.getByRole('heading', { name: 'Feed connectors' })).toBeVisible()
    await expect(page.getByText(`Signed in as ${username}`)).toBeVisible()
  })
})
