import '@testing-library/jest-dom/vitest'
import { afterEach, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import i18n from '../i18n'

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
  if (i18n.language !== 'en') {
    void i18n.changeLanguage('en')
  }
})

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

globalThis.ResizeObserver = globalThis.ResizeObserver ?? ResizeObserverStub

// jsdom has no layout, so Range lacks the geometry methods CodeMirror's
// measure cycle calls (it logs a TypeError on every edit otherwise).
// Empty geometry is fine: tests assert on content, not on pixel positions.
if (typeof Range.prototype.getClientRects !== 'function') {
  Range.prototype.getClientRects = function getClientRects() {
    return Object.assign([], { item: () => null }) as unknown as DOMRectList
  }
}
if (typeof Range.prototype.getBoundingClientRect !== 'function') {
  Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0)
}

// jsdom doesn't implement the Blob-URL APIs our download helpers call.
if (typeof URL.createObjectURL !== 'function') {
  URL.createObjectURL = () => 'blob:mock-url'
}
if (typeof URL.revokeObjectURL !== 'function') {
  URL.revokeObjectURL = () => {}
}

// jsdom tries to actually navigate on an <a download> click (it doesn't
// implement download semantics), logging a noisy "not implemented:
// navigation" error. Our download helpers only need the click to fire.
const originalAnchorClick = HTMLAnchorElement.prototype.click
HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
  if (this.hasAttribute('download')) return
  return originalAnchorClick.call(this)
}
