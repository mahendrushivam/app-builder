// Views behind React.lazy import their module on first render. In Vitest a
// cold import is a Vite transform, and for the recharts-based DownloadsPanel
// that takes ~1.7 s on an idle machine: longer than Testing Library's
// findBy* timeout. Whether a test passed then depended on whether another file
// had already warmed the transform cache (order- and load-dependent flakiness).
//
// Preload the modules a test file needs in beforeAll, so React.lazy resolves
// from the module cache and the tests wait on behaviour, not on compilation.
const lazyModules = {
  codeEditor: () => import('../components/CodeEditor'),
  downloadsPanel: () => import('../components/DownloadsPanel'),
  appDetailPage: () => import('../pages/AppDetailPage'),
  analyticsPage: () => import('../pages/AnalyticsPage'),
}

export type LazyModule = keyof typeof lazyModules

/** Generous timeout for the preloading hook itself (cold transforms on slow CI). */
export const PRELOAD_TIMEOUT_MS = 30_000

export async function preloadLazy(...names: LazyModule[]): Promise<void> {
  await Promise.all(names.map((name) => lazyModules[name]()))
}
