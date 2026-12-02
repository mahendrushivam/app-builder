import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createConnector, downloadZipViaDialog, registerAndLogin, saveChanges, uniqueUsername } from './fixtures'

const unique = (prefix: string) => `${prefix} ${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`

/** Real keyboard typing at the end of the CodeMirror document. */
async function typeAtEnd(page: Page, text: string) {
  const editor = page.locator('.cm-content')
  await editor.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.type(text)
}

test.describe('Milestone 4: scripts and ZIP packages (real API + Postgres)', () => {
  test.beforeEach(async ({ page }) => {
    await registerAndLogin(page, uniqueUsername('pkg'))
  })

  test('writes a Python script in CodeMirror, saves it as a version, and ships it in the ZIP', async ({ page }) => {
    const name = unique('Scripted')
    await createConnector(page, { name, endpoint: 'https://api.example.com/feed' })

    await page.getByRole('tab', { name: /Scripts/ }).click()
    await page.getByRole('button', { name: 'Python script (.py)' }).click()
    const editor = page.getByRole('textbox', { name: 'Code of fetch.py' })
    await expect(editor).toContainText('API_KEY = os.environ.get("API_KEY", "")')

    await typeAtEnd(page, '\nprint("typed in e2e")')
    await expect(page.getByText('Unsaved changes (1 field)')).toBeVisible()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Saved as version 2')).toBeVisible()

    await page.reload()
    // CodeMirror only renders lines in view: jump to the end before reading.
    const reloaded = page.getByRole('textbox', { name: 'Code of fetch.py' })
    await reloaded.click()
    await page.keyboard.press('Control+End')
    await expect(reloaded).toContainText('print("typed in e2e")')

    const files = await downloadZipViaDialog(page)
    expect(files.__filename).toMatch(/-v2\.zip$/)
    const scriptPath = Object.keys(files).find((p) => p.endsWith('/scripts/fetch.py'))!
    expect(scriptPath).toBeTruthy()
    expect(files[scriptPath]).toContain('print("typed in e2e")')

    // The shipped script is valid Python.
    const dir = mkdtempSync(join(tmpdir(), 'e2e-pkg-'))
    writeFileSync(join(dir, 'fetch.py'), files[scriptPath])
    expect(() => execFileSync('python3', ['-m', 'py_compile', join(dir, 'fetch.py')], { stdio: 'pipe' })).not.toThrow()

    const manifest = JSON.parse(files[Object.keys(files).find((p) => p.endsWith('/connector.json'))!])
    expect(manifest).toMatchObject({ name, version: 2, scripts: [{ path: 'scripts/fetch.py', language: 'python' }] })

    await page.getByRole('tab', { name: /Versions/ }).click()
    await expect(page.getByRole('cell', { name: 'Updated scripts' })).toBeVisible()
  })

  test('renames a script (language follows the extension) and blocks saving an invalid name', async ({ page }) => {
    await createConnector(page, { name: unique('Renamed') })
    await page.getByRole('tab', { name: /Scripts/ }).click()
    await page.getByRole('button', { name: 'JavaScript script (.js)' }).click()
    await expect(page.getByRole('textbox', { name: 'Code of fetch.js' })).toContainText('process.env')

    const filename = page.getByLabel('File name')
    await filename.fill('transform.py')
    await expect(page.locator('.scripts-toolbar .ui-badge')).toHaveText('Python')
    await filename.fill('bad name.py')
    await expect(page.getByText(/Use a simple name ending in/)).toBeVisible()
    await page.getByRole('button', { name: 'Save changes' }).click()
    await expect(page.getByText('Fix the script problems before saving')).toBeVisible()

    await filename.fill('transform.mjs')
    await saveChanges(page)
  })

  test('the editor indents with Tab, and Esc then Tab leaves it (keyboard users never get trapped)', async ({ page }) => {
    await createConnector(page, { name: unique('Keyboard') })
    await page.getByRole('tab', { name: /Scripts/ }).click()
    await page.getByRole('button', { name: 'Python script (.py)' }).click()
    const editor = page.getByRole('textbox', { name: 'Code of fetch.py' })
    await editor.click()
    await page.keyboard.press('Tab')
    await expect(editor).toBeFocused()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Tab')
    await expect(editor).not.toBeFocused()
  })
})

test.describe('Milestone 5: download metrics (real API + Postgres)', () => {
  test.beforeEach(async ({ page }) => {
    await registerAndLogin(page, uniqueUsername('metrics'))
  })

  test('records each completed download and reports it on the Downloads tab and the list', async ({ page }) => {
    const name = unique('Measured')
    await createConnector(page, { name, endpoint: 'https://api.example.com/feed' })

    await page.getByRole('tab', { name: /Downloads/ }).click()
    await expect(page.getByRole('heading', { name: 'Not downloaded yet' })).toBeVisible()

    await downloadZipViaDialog(page)
    await downloadZipViaDialog(page)
    await expect(page.getByText(/Downloaded .*-v1\.zip/).first()).toBeVisible()

    const tile = page.locator('.stat-tile').filter({ hasText: 'Downloads' }).first()
    await expect(tile.locator('.stat-tile-value')).toHaveText('2')
    await expect(page.locator('.stat-tile').filter({ hasText: 'Unique downloaders' }).locator('.stat-tile-value')).toHaveText('1')
    await expect(page.locator('.stat-tile').filter({ hasText: 'On the current version' }).locator('.stat-tile-value')).toHaveText('100%')
    await expect(page.getByRole('heading', { name: 'Recent downloads' })).toBeVisible()

    await page.getByRole('tab', { name: /Activity/ }).click()
    await expect(page.getByRole('cell', { name: /Downloaded ZIP \(version 1\)/ }).first()).toBeVisible()

    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Connectors' }).click()
    await page.getByRole('searchbox', { name: 'Search connectors' }).fill(name)
    const row = page.getByRole('row').filter({ has: page.getByRole('cell', { name, exact: true }) })
    await expect(row.getByRole('img', { name: '2 downloads in the last 30 days' })).toBeVisible()

    // A quick download from the row menu counts too.
    const downloadPromise = page.waitForEvent('download')
    await row.getByRole('button', { name: `Actions for ${name}` }).click()
    await page.getByRole('menuitem', { name: /Download ZIP/ }).click()
    await downloadPromise
    await expect(row.getByRole('img', { name: '3 downloads in the last 30 days' })).toBeVisible()
  })

  test('shows workspace download metrics on Analytics', async ({ page }) => {
    await createConnector(page, { name: unique('Workspace') })
    await downloadZipViaDialog(page)
    await page.getByRole('link', { name: 'Analytics' }).click()
    await expect(page).toHaveURL(/\/analytics/)
    await page.getByRole('tab', { name: 'Downloads', exact: true }).click()
    await expect(page.getByText('Downloads across the workspace')).toBeVisible()
    await expect(page.locator('.stat-tile').filter({ hasText: 'Total downloads' }).locator('.stat-tile-value')).not.toHaveText('0')
    await expect(page.getByRole('heading', { name: 'Top connectors' })).toBeVisible()
    await page.getByRole('radio', { name: '7 days' }).click()
    await expect(page.getByRole('radio', { name: '7 days' })).toHaveAttribute('aria-checked', 'true')
  })
})
