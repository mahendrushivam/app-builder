import { useState } from 'react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import userEvent from '@testing-library/user-event'
import ScriptsPanel from '../ScriptsPanel'
import * as download from '../../download'
import { PRELOAD_TIMEOUT_MS, preloadLazy } from '../../test/preloadLazy'
import type { DraftScript } from '../../lib/connectorChanges'
import type { Parameter } from '../../types'

beforeAll(() => preloadLazy('codeEditor'), PRELOAD_TIMEOUT_MS)

const parameters: Parameter[] = [
  { id: 'p1', key: 'base_url', type: 'string', required: true, value: 'https://x.io' },
  { id: 'p2', key: 'api_key', type: 'secret', required: true, value: '' },
]

let latest: DraftScript[] = []

function Harness({ initial = [] }: { initial?: DraftScript[] }) {
  const [scripts, setScripts] = useState(initial)
  latest = scripts
  return (
    <ScriptsPanel
      scripts={scripts}
      onChange={setScripts}
      connectorName="Shopify Orders"
      endpoint="https://api.shop.com/orders"
      parameters={parameters}
    />
  )
}

const script = (filename: string, content = 'print(1)\n'): DraftScript => ({
  id: filename,
  filename,
  language: filename.endsWith('.py') ? 'python' : 'javascript',
  content,
})

describe('ScriptsPanel', () => {
  afterEach(() => vi.restoreAllMocks())

  it('starts empty and adds a Python starter that reads the connector settings from env vars', async () => {
    render(<Harness />)
    expect(screen.getByRole('heading', { name: 'No scripts yet' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Python script (.py)' }))

    expect(screen.getByLabelText('File name')).toHaveValue('fetch.py')
    const editor = await screen.findByRole('textbox', { name: 'Code of fetch.py' })
    expect(editor).toHaveTextContent('API_KEY = os.environ.get("API_KEY", "")')
    expect(latest).toHaveLength(1)
    expect(latest[0]).toMatchObject({ filename: 'fetch.py', language: 'python' })
  })

  it('adds a JavaScript script from the menu and selects it', async () => {
    render(<Harness initial={[script('fetch.py')]} />)
    await userEvent.click(screen.getByRole('button', { name: '+ Add script ▾' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'JavaScript script (.js)' }))
    expect(screen.getByLabelText('File name')).toHaveValue('fetch.js')
    expect(screen.getByRole('button', { name: /^fetch\.js/ })).toHaveAttribute('aria-current', 'true')
    expect(await screen.findByRole('textbox', { name: 'Code of fetch.js' })).toHaveTextContent('process.env.API_KEY')
  })

  it('derives the language from the extension when renaming', async () => {
    render(<Harness initial={[script('fetch.py')]} />)
    const name = screen.getByLabelText('File name')
    await userEvent.clear(name)
    await userEvent.type(name, 'transform.mjs')
    expect(latest[0]).toMatchObject({ filename: 'transform.mjs', language: 'javascript' })
    expect(screen.getByText('JavaScript', { selector: '.ui-badge' })).toBeInTheDocument()
  })

  it('explains invalid and duplicate file names inline', async () => {
    render(<Harness initial={[script('a.py'), script('b.py')]} />)
    const name = screen.getByLabelText('File name')
    await userEvent.clear(name)
    await userEvent.type(name, '../evil.py')
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText(/Use a simple name ending in .py, .js or .mjs/)).toBeInTheDocument()
    await userEvent.clear(name)
    await userEvent.type(name, 'B.py')
    expect(screen.getByText('Another script already uses this name.')).toBeInTheDocument()
  })

  it('shows size against the 64 KB limit', async () => {
    render(<Harness initial={[script('big.js', 'x'.repeat(65 * 1024))]} />)
    expect(screen.getByText('65.0 KB of 64 KB')).toHaveClass('scripts-size-over')
  })

  it('downloads a single file and removes scripts', async () => {
    const save = vi.spyOn(download, 'saveBlob').mockImplementation(() => {})
    render(<Harness initial={[script('a.py'), script('b.py')]} />)
    await userEvent.click(screen.getByRole('button', { name: 'Download a.py' }))
    expect(save).toHaveBeenCalledWith('a.py', expect.objectContaining({ size: 9 }))
    await userEvent.click(screen.getByRole('button', { name: 'Remove a.py' }))
    expect(latest.map((s) => s.filename)).toEqual(['b.py'])
    expect(screen.getByLabelText('File name')).toHaveValue('b.py')
  })

  it('stops at 10 scripts', async () => {
    render(<Harness initial={Array.from({ length: 10 }, (_, i) => script(`s${i}.py`))} />)
    expect(screen.getByText('10 of 10 scripts')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '+ Add script ▾' }))
    const menu = screen.getByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: 'Python script (.py)' })).toBeDisabled()
  })

  it('edits in CodeMirror flow into the draft', async () => {
    render(<Harness initial={[script('a.py', 'x = 1\n')]} />)
    const editor = await screen.findByRole('textbox', { name: 'Code of a.py' })
    // jsdom can't emulate contenteditable typing; drive CodeMirror through its
    // own transaction API (real typing is covered by the Playwright suite).
    const view = EditorView.findFromDOM(editor.closest('.cm-editor') as HTMLElement)!
    act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: 'y = 2\n' } }))
    await waitFor(() => expect(latest[0].content).toBe('x = 1\ny = 2\n'))
  })
})
