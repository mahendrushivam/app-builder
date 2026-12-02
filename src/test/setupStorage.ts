// Must run before any other setup file or module that touches localStorage
// (src/i18n reads it at import time) — it's listed first in vitest.config.ts.
//
// Why this exists:
// Node ships its own Web Storage globals (`localStorage`, `sessionStorage`):
// on by default from Node 25, and behind --experimental-webstorage on Node
// 22/24. Vitest's jsdom environment only copies a window property onto the
// global if the global doesn't already have it, or if the name is on Vitest's
// own allow-list, which doesn't include the two storage globals. So on those
// Node versions the tests got Node's storage instead of jsdom's, and without
// --localstorage-file Node's is unusable: the first
// `localStorage.getItem(STORAGE_KEY)` (src/i18n/index.ts) throws, and every
// suite fails during setup.
//
// Fix: point both globals back at jsdom's real, per-origin Storage (what the
// browser code is written against). If there's no jsdom window (a file using
// `@vitest-environment node`, or another DOM shim without storage), fall back
// to the in-memory MemoryStorage mock (./memoryStorage.ts).

import { MemoryStorage } from './memoryStorage'

type StorageKey = 'localStorage' | 'sessionStorage'

interface JsdomGlobal {
  jsdom?: { window?: Window & typeof globalThis }
}

const jsdomWindow = (globalThis as typeof globalThis & JsdomGlobal).jsdom?.window

function define(key: string, value: unknown) {
  Object.defineProperty(globalThis, key, {
    value,
    configurable: true,
    enumerable: true,
    writable: true,
  })
}

function jsdomStorage(key: StorageKey): Storage | undefined {
  try {
    // jsdom throws a SecurityError for opaque origins (e.g. url: 'about:blank').
    return jsdomWindow?.[key] ?? undefined
  } catch {
    return undefined
  }
}

// (`Storage` itself needs no fix: it is on Vitest's allow-list, so it's
// already jsdom's class and `localStorage instanceof Storage` holds.)
for (const key of ['localStorage', 'sessionStorage'] as const) {
  define(key, jsdomStorage(key) ?? new MemoryStorage())
}
