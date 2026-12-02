import type { FeedApp } from './types'

function triggerDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

export function downloadJSON(filename: string, data: unknown): void {
  triggerDownload(filename, new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
}

function escapeCSVCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value)
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export function toCSV(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return ''
  const headers = Object.keys(rows[0])
  const lines = [
    headers.join(','),
    ...rows.map((row) => headers.map((h) => escapeCSVCell(row[h])).join(',')),
  ]
  return lines.join('\n')
}

export function downloadCSV(filename: string, rows: Record<string, unknown>[]): void {
  triggerDownload(filename, new Blob([toCSV(rows)], { type: 'text/csv' }))
}

export function slugify(text: string): string {
  return (
    (text || 'app')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)/g, '') || 'app'
  )
}

/**
 * Exports never contain secret values: a `secret` parameter keeps its key,
 * type and required flag, but its value is blanked. Applies to every JSON
 * export (single connector and bulk), so a downloaded file can be shared or
 * committed safely. Re-importing yields the same connector with empty
 * secrets to fill in.
 */
export function redactSecrets(app: FeedApp): FeedApp {
  return {
    ...app,
    parameters: app.parameters.map((p) => (p.type === 'secret' ? { ...p, value: '' } : p)),
  }
}

/** Reads a user-picked file as text (FileReader: widest support, incl. jsdom). */
export function readFileText(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsText(file)
  })
}

/** Saves a Blob received from the API (e.g. a ZIP) under `filename`. */
export function saveBlob(filename: string, blob: Blob): void {
  triggerDownload(filename, blob)
}
