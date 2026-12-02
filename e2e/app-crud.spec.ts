import { readFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import type { Browser, Page } from '@playwright/test'
import { createConnector, downloadZipViaDialog, dragPastRow, registerAndLogin, saveChanges, uniqueUsername } from './fixtures'

const unique = (prefix: string) => `${prefix} ${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`

async function secondUser(browser: Browser): Promise<Page> {
  const context = await browser.newContext()
  const page = await context.newPage()
  await registerAndLogin(page, uniqueUsername('bob'))
  return page
}

test.describe('Connector core flows (real API + Postgres)', () => {
  test.beforeEach(async ({ page }) => {
    await registerAndLogin(page, uniqueUsername('crud'))
  })

  test('creates a connector with the dialog, edits it, saves one version, and lists it', async ({ page }) => {
    const name = unique('Weather Feed')
    await createConnector(page, { name, preset: false })
    await expect(page.getByTitle('Current version')).toHaveText('v1')

    await page.getByLabel('Name').fill(`${name} EU`)
    await page.getByLabel('Feed Endpoint / URL').fill('https://example.com/weather')
    await expect(page.getByText('Unsaved changes (2 fields)')).toBeVisible()
    await expect(page.getByRole('button', { name: '⬇ Download ZIP' })).toBeDisabled()

    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Saved as version 2')).toBeVisible()
    await expect(page.getByTitle('Current version')).toHaveText('v2')

    await page.getByRole('tab', { name: /Activity/ }).click()
    await expect(page.getByText('Updated name and endpoint')).toBeVisible()

    await page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Connectors' }).click()
    await expect(page).toHaveURL(/\/$/)
    await page.getByRole('searchbox', { name: 'Search connectors' }).fill(`${name} EU`)
    // The E2E database persists across runs: always scope assertions to this test's row.
    const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name: `${name} EU`, exact: true }) })
    await expect(row.getByText('https://example.com/weather')).toBeVisible()
  })

  test('applies a preset, reorders parameters by drag-and-drop, and saves', async ({ page }) => {
    await createConnector(page, { name: unique('Dragged'), preset: false })
    await page.getByRole('button', { name: '✨ Apply REST API Preset' }).click()

    const keyInputs = page.locator('input[placeholder="e.g. api_key"]')
    await expect(keyInputs).toHaveCount(3)
    await expect(page.getByRole('button', { name: '✨ Apply REST API Preset' })).toBeDisabled()

    const handles = page.locator('[title="Drag to reorder"]')
    await dragPastRow(page, handles.nth(0), handles.nth(2))
    await expect(keyInputs.nth(0)).toHaveValue('api_key')
    await expect(keyInputs.nth(1)).toHaveValue('timeout_ms')
    await expect(keyInputs.nth(2)).toHaveValue('base_url')

    await saveChanges(page)
    await page.reload()
    await expect(keyInputs.nth(0)).toHaveValue('api_key') // persisted order
    await page.getByRole('tab', { name: /Activity/ }).click()
    await expect(page.getByText('Updated parameters')).toBeVisible()
  })

  test('keeps secrets write-only: saved, never shown, never exported', async ({ page }) => {
    await createConnector(page, { name: unique('Secretive'), endpoint: 'https://api.example.com' })
    await page.getByLabel('Value of api_key').fill('sk_live_do_not_leak')
    await saveChanges(page)

    await page.reload()
    const secret = page.getByLabel('Value of api_key')
    await expect(secret).toHaveValue('')
    await expect(secret).toHaveAttribute('placeholder', /saved: type to replace/)
    await expect(page.getByText('1 required parameter has no value')).toBeVisible() // base_url still empty

    // Neither export format contains the secret value.
    const manifestDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: 'More download options' }).click()
    await page.getByRole('menuitem', { name: /Export connector.json/ }).click()
    const manifest = await readFile(await (await manifestDownload).path(), 'utf8')
    expect(manifest).toContain('"api_key"')
    expect(manifest).not.toContain('sk_live_do_not_leak')

    const files = await downloadZipViaDialog(page)
    const all = Object.values(files).join('\n')
    expect(all).toContain('API_KEY=')
    expect(all).not.toContain('sk_live_do_not_leak')
  })

  test('prompts before leaving or logging out with unsaved changes', async ({ page }) => {
    await createConnector(page, { name: unique('Guarded') })
    await page.getByLabel('Name').fill('Unsaved name')

    await page.getByRole('link', { name: 'Analytics' }).click()
    const dialog = page.getByRole('dialog', { name: 'Leave without saving?' })
    await dialog.getByRole('button', { name: 'Keep editing' }).click()
    await expect(page.getByLabel('Name')).toHaveValue('Unsaved name')

    await page.getByRole('button', { name: 'Log out' }).click()
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Discard changes' }).click()
    await expect(page).toHaveURL(/\/login/)

    // Closing/reloading the tab gets the browser's native prompt.
    await registerAndLogin(page, uniqueUsername('guard2'))
    await createConnector(page, { name: unique('Native') })
    await page.getByLabel('Name').fill('Unsaved again')
    const nativePrompt = page.waitForEvent('dialog')
    await page.close({ runBeforeUnload: true })
    const prompt = await nativePrompt
    expect(prompt.type()).toBe('beforeunload')
    await prompt.dismiss()
  })

  test('restores an earlier version as a new version', async ({ page }) => {
    const name = unique('Versioned')
    await createConnector(page, { name })
    await page.getByLabel('Name').fill(`${name} v2`)
    await saveChanges(page)

    await page.getByRole('tab', { name: /Versions/ }).click()
    await page.getByRole('button', { name: 'Restore version 1' }).click()
    await page.getByRole('dialog', { name: 'Restore version 1?' }).getByRole('button', { name: 'Restore' }).click()

    await expect(page.getByText('Restored version 1 as version 3')).toBeVisible()
    await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible()
    await expect(page.getByRole('cell', { name: 'Restored version 1' })).toBeVisible()
  })

  test('is shared across users, and a stale save gets a conflict instead of overwriting', async ({ page, browser }) => {
    const name = unique('Shared')
    await createConnector(page, { name })
    const url = page.url()

    const bob = await secondUser(browser)
    await bob.goto(url)
    await expect(bob.getByRole('heading', { name, level: 2 })).toBeVisible()
    await bob.getByLabel('Description').fill('Bob was here')
    await saveChanges(bob)

    // Alice still has version 1 loaded.
    await page.getByLabel('Description').fill('Alice was here')
    await page.getByRole('button', { name: 'Save changes' }).click()
    const banner = page.getByRole('alert').filter({ hasText: 'Someone else saved version 2' })
    await expect(banner).toBeVisible()
    await banner.getByRole('button', { name: 'Reload latest' }).click()
    await expect(page.getByLabel('Description')).toHaveValue('Bob was here')
    await bob.context().close()
  })

  test('searches and filters the list server-side, with state in the URL', async ({ page }) => {
    const tag = unique('Zeta').replace(' ', '')
    await createConnector(page, { name: `${tag} Alpha`, endpoint: 'https://a.example.com' })
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Connectors' }).click()
    await createConnector(page, { name: `${tag} Beta`, type: 'Webhook' })
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Connectors' }).click()

    await page.getByRole('searchbox', { name: 'Search connectors' }).fill(tag)
    await expect(page).toHaveURL(new RegExp(`q=${tag}`))
    await expect(page.getByText('2 connectors', { exact: false })).toBeVisible()
    await page.getByRole('button', { name: /^Webhook/ }).click()
    await expect(page.getByRole('cell', { name: `${tag} Beta`, exact: true })).toBeVisible()
    await expect(page.getByRole('cell', { name: `${tag} Alpha`, exact: true })).toHaveCount(0)

    await page.reload() // URL state survives a reload
    await expect(page.getByRole('searchbox', { name: 'Search connectors' })).toHaveValue(tag)
    await expect(page.getByRole('button', { name: /^Webhook/ })).toHaveAttribute('aria-pressed', 'true')
  })

  test('customizes which list columns are visible', async ({ page }) => {
    await createConnector(page, { name: unique('Columns') })
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Connectors' }).click()
    await expect(page.getByRole('columnheader', { name: 'Endpoint' })).toBeVisible()

    await page.getByRole('button', { name: '⚙ Columns' }).click()
    await page.getByRole('checkbox', { name: 'Endpoint' }).uncheck()
    await expect(page.getByRole('columnheader', { name: 'Endpoint' })).toHaveCount(0)

    await page.reload()
    await expect(page.getByRole('columnheader', { name: 'Endpoint' })).toHaveCount(0)
    await expect(page.getByRole('columnheader', { name: 'Name' })).toBeVisible()
  })

  test('deletes a connector from the list via its row menu and a confirm dialog', async ({ page }) => {
    const name = unique('To Delete')
    await createConnector(page, { name })
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Connectors' }).click()
    await page.getByRole('searchbox', { name: 'Search connectors' }).fill(name)
    await expect(page.getByRole('cell', { name, exact: true })).toBeVisible()

    await page.getByRole('button', { name: `Actions for ${name}` }).click()
    await page.getByRole('menuitem', { name: /Delete/ }).click()
    await page.getByRole('dialog', { name: `Delete "${name}"?` }).getByRole('button', { name: 'Delete connector' }).click()

    await expect(page.getByText('Connector deleted')).toBeVisible()
    await expect(page.getByText('No connectors match these filters')).toBeVisible()
  })

  test('imports connectors saved in this browser before the database existed', async ({ page }) => {
    const legacyName = unique('Legacy Local')
    await page.evaluate((n) => {
      localStorage.setItem(
        'app-builder:apps',
        JSON.stringify([
          {
            id: crypto.randomUUID(),
            name: n,
            connectorType: 'RSS / Atom',
            endpoint: 'https://legacy.example.com/rss',
            parameters: [{ id: 'p1', key: 'feed_url', value: 'https://legacy.example.com/rss', type: 'string', required: true }],
          },
        ]),
      )
    }, legacyName)
    await page.reload()
    await page.getByRole('button', { name: 'Import 1 connector' }).click()
    await expect(page.getByText('Imported 1 connector.')).toBeVisible()
    await page.getByRole('searchbox', { name: 'Search connectors' }).fill(legacyName)
    await expect(page.getByRole('cell', { name: legacyName, exact: true })).toBeVisible()
    expect(await page.evaluate(() => localStorage.getItem('app-builder:apps'))).toBeNull()
  })
})
