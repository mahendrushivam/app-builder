import { readFile } from 'node:fs/promises'
import { strFromU8, unzipSync } from 'fflate'
import type { Locator, Page } from '@playwright/test'

export function uniqueUsername(prefix = 'e2e'): string {
  return `${prefix}_${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`
}

export const DEFAULT_PASSWORD = 'password123'

export async function registerAndLogin(
  page: Page,
  username: string,
  password = DEFAULT_PASSWORD,
): Promise<void> {
  await page.goto('/login')
  await page.getByText("Don't have an account? Sign up").click()
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.getByRole('heading', { name: 'Feed connectors' }).waitFor()
}

/**
 * Creates a connector through the "New feed connector" dialog and waits for
 * its detail page. The dialog applies the type's recommended parameters
 * unless `preset` is false.
 */
export async function createConnector(
  page: Page,
  { name = `E2E Connector ${Date.now()}`, type = 'REST API', endpoint = '', preset = true } = {},
): Promise<void> {
  // The empty state repeats the button, so take the header one.
  await page.getByRole('button', { name: '+ New connector' }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New feed connector' })
  await dialog.getByLabel('Name').fill(name)
  const escaped = type.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  await dialog.getByRole('radio', { name: new RegExp(`^${escaped}`) }).check({ force: true })
  if (endpoint) await dialog.getByLabel('Endpoint / URL').fill(endpoint)
  const presetBox = dialog.getByRole('checkbox', { name: /Add recommended/ })
  if ((await presetBox.count()) > 0 && !preset) await presetBox.uncheck()
  await dialog.getByRole('button', { name: 'Create connector' }).click()
  await page.waitForURL(/\/connectors\//)
  await page.getByRole('heading', { name, level: 2 }).waitFor()
}

/** Saves the open connector and waits until the save has landed. */
export async function saveChanges(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Save changes' }).click()
  await page.getByText('All changes saved').waitFor()
}

// dnd-kit's PointerSensor needs a real, multi-step pointer gesture — a
// single locator.dragTo() jump doesn't give it enough intermediate
// pointermove events to update its collision detection. Landing exactly on
// one adjacent row is pixel-sensitive to dnd-kit's internals, so this drags
// well past the target row (not just onto it) for an unambiguous "moved
// past here" outcome instead of fighting for an exact single-row swap.
export async function dragPastRow(page: Page, source: Locator, target: Locator): Promise<void> {
  // Mouse moves only work inside the viewport: bring the rows into view first
  // (on a 720px-tall window the parameter table can start below the fold).
  await target.scrollIntoViewIfNeeded()
  await source.scrollIntoViewIfNeeded()
  const sourceBox = await source.boundingBox()
  const targetBox = await target.boundingBox()
  if (!sourceBox || !targetBox) {
    throw new Error('dragPastRow: could not measure source/target bounding box')
  }

  const startX = sourceBox.x + sourceBox.width / 2
  const startY = sourceBox.y + sourceBox.height / 2
  const endX = targetBox.x + targetBox.width / 2
  const endY = targetBox.y + targetBox.height * 1.5

  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(endX, endY, { steps: 20 })
  await page.mouse.up()
}

/**
 * Opens the download dialog on a connector page, downloads the ZIP and
 * returns its files as { "<root>/<path>": text }.
 */
export async function downloadZipViaDialog(page: Page): Promise<Record<string, string>> {
  // The header split button (an empty Downloads tab has its own Download button).
  await page.getByRole('button', { name: '⬇ Download ZIP' }).first().click()
  const dialog = page.getByRole('dialog', { name: /^Download / })
  await dialog.getByText('connector.json').waitFor()
  const downloadPromise = page.waitForEvent('download')
  await dialog.getByRole('button', { name: /Download (ZIP|anyway) ·/ }).click()
  const download = await downloadPromise
  // The browser's download event fires before the app finishes: wait for the
  // dialog to close so later steps don't race it.
  await dialog.waitFor({ state: 'hidden' })
  const entries = unzipSync(new Uint8Array(await readFile(await download.path())))
  const files: Record<string, string> = { __filename: download.suggestedFilename() }
  for (const [path, bytes] of Object.entries(entries)) files[path] = strFromU8(bytes)
  return files
}
