import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { byteSize, languageFromFilename, nextFilename, scriptProblems, scriptTemplate } from '../scripts'
import type { DraftScript } from '../connectorChanges'
import type { Parameter } from '../../types'

const s = (filename: string, content = '', id = filename): DraftScript => ({
  id,
  filename,
  language: languageFromFilename(filename) ?? 'python',
  content,
})

describe('languageFromFilename', () => {
  it.each([
    ['fetch.py', 'python'],
    ['Fetch.PY', 'python'],
    ['transform.js', 'javascript'],
    ['module.mjs', 'javascript'],
    ['notes.txt', null],
    ['py', null],
  ])('%s → %s', (name, lang) => {
    expect(languageFromFilename(name)).toBe(lang)
  })
})

describe('scriptProblems (mirror of the server rules)', () => {
  it('accepts valid, unique, small scripts', () => {
    expect(scriptProblems([s('fetch.py'), s('transform.js')]).size).toBe(0)
  })

  it.each(['../evil.py', 'dir/evil.py', '.hidden.py', 'notes.txt', 'evilpy', ''])('flags the filename "%s"', (name) => {
    expect(scriptProblems([{ ...s('x.py'), filename: name }]).get('x.py')).toBe('filename')
  })

  it('flags an extension that does not match the language', () => {
    expect(scriptProblems([{ ...s('x.js'), language: 'python' }]).get('x.js')).toBe('filename')
  })

  it('flags every file in a case-insensitive duplicate', () => {
    const problems = scriptProblems([s('Fetch.py', '', 'a'), s('fetch.py', '', 'b'), s('other.py', '', 'c')])
    expect(problems.get('a')).toBe('duplicate')
    expect(problems.get('b')).toBe('duplicate')
    expect(problems.get('c')).toBeUndefined()
  })

  it('flags scripts over 64 KB (UTF-8 bytes, not characters)', () => {
    expect(byteSize('é')).toBe(2)
    expect(scriptProblems([s('big.js', 'é'.repeat(32 * 1024 + 1))]).get('big.js')).toBe('size')
    expect(scriptProblems([s('ok.js', 'x'.repeat(64 * 1024))]).size).toBe(0)
  })
})

describe('nextFilename', () => {
  it('picks the first free name per language', () => {
    expect(nextFilename('python', [])).toBe('fetch.py')
    expect(nextFilename('python', [s('fetch.py'), s('fetch_2.py')])).toBe('fetch_3.py')
    expect(nextFilename('javascript', [s('fetch.py')])).toBe('fetch.js')
  })
})

describe('scriptTemplate', () => {
  const parameters: Parameter[] = [
    { id: '1', key: 'base_url', type: 'string', required: true, value: '' },
    { id: '2', key: 'api-key', type: 'secret', required: true, value: '' },
    { id: '3', key: '2fa token', type: 'string', required: false, value: '' },
    { id: '4', key: '  ', type: 'string', required: false, value: '' },
  ]
  // A hostile name: quotes, a docstring terminator and a newline must not break the syntax.
  const ctx = { connectorName: 'Shopify "Orders" """ \n end', endpoint: 'https://api.shop.com/orders', parameters }
  const dir = mkdtempSync(join(tmpdir(), 'templates-'))

  it('reads every parameter from env vars named like .env.example (secrets included)', () => {
    const py = scriptTemplate('python', ctx)
    expect(py).toContain('BASE_URL = os.environ.get("BASE_URL", "")')
    expect(py).toContain('API_KEY = os.environ.get("API_KEY", "")')
    expect(py).toContain('_2FA_TOKEN = os.environ.get("2FA_TOKEN", "")') // identifier-safe variable, same env name
    expect(py).toContain('headers["Authorization"] = f"Bearer {API_KEY}"')
    expect(py).toContain('"https://api.shop.com/orders"')
    const js = scriptTemplate('javascript', ctx)
    expect(js).toContain("const API_KEY = process.env.API_KEY ?? ''")
    expect(js).toContain("const _2FA_TOKEN = process.env['2FA_TOKEN'] ?? ''")
  })

  it('generates Python that compiles', () => {
    const file = join(dir, 'fetch.py')
    writeFileSync(file, scriptTemplate('python', ctx))
    expect(() => execFileSync('python3', ['-m', 'py_compile', file], { stdio: 'pipe' })).not.toThrow()
  })

  it('generates JavaScript that parses', () => {
    const file = join(dir, 'fetch.js')
    writeFileSync(file, scriptTemplate('javascript', ctx))
    expect(() => execFileSync('node', ['--check', file], { stdio: 'pipe' })).not.toThrow()
  })
})
