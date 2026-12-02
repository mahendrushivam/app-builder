import { describe, expect, it } from 'vitest'
import { MemoryStorage } from '../memoryStorage'

// Guards setupStorage.ts: on Node versions with built-in Web Storage
// (Node 25+, or 22/24 with --experimental-webstorage) the globals used to be
// Node's unusable storage instead of jsdom's.
describe('storage globals in the jsdom test environment', () => {
  const jsdomWindow = (globalThis as unknown as { jsdom: { window: Window & typeof globalThis } }).jsdom.window

  it.each(['localStorage', 'sessionStorage'] as const)('%s is jsdom’s Storage', (key) => {
    expect(globalThis[key]).toBe(jsdomWindow[key])
    expect(window[key]).toBe(globalThis[key])
    expect(globalThis[key]).toBeInstanceOf(Storage)
  })

  it('localStorage round-trips values like a browser', () => {
    localStorage.setItem('app-builder:lang', 'es')
    expect(localStorage.getItem('app-builder:lang')).toBe('es')
    expect(localStorage.getItem('missing')).toBeNull()
    localStorage.clear()
    expect(localStorage.length).toBe(0)
  })

  it('sessionStorage is separate from localStorage', () => {
    sessionStorage.setItem('k', 'session')
    expect(localStorage.getItem('k')).toBeNull()
    sessionStorage.clear()
  })
})

describe('MemoryStorage (fallback when no jsdom storage exists)', () => {
  it('implements the Storage semantics our code relies on', () => {
    const s = new MemoryStorage()
    expect(s.getItem('a')).toBeNull()
    s.setItem('a', '1')
    s.setItem('b', 2 as unknown as string)
    expect(s.getItem('b')).toBe('2')
    expect(s.length).toBe(2)
    expect(s.key(0)).toBe('a')
    expect(s.key(5)).toBeNull()
    s.setItem('a', 'updated')
    expect(s.getItem('a')).toBe('updated')
    expect(s.key(0)).toBe('a')
    s.removeItem('a')
    expect(s.getItem('a')).toBeNull()
    s.clear()
    expect(s.length).toBe(0)
  })

  it('keeps separate data per instance', () => {
    const a = new MemoryStorage()
    const b = new MemoryStorage()
    a.setItem('k', 'v')
    expect(b.getItem('k')).toBeNull()
  })
})
