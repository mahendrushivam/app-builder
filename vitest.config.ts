import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    // setupStorage must come first: it fixes the storage globals before
    // setup.ts imports src/i18n, which reads localStorage at import time.
    setupFiles: ['./src/test/setupStorage.ts', './src/test/setup.ts'],
    css: true,
    // Playwright E2E specs (./e2e) are a separate suite run via
    // `npm run test:e2e`, and ./server is its own Node package — exclude
    // both (plus the usual defaults) so Vitest doesn't try to collect
    // @playwright/test files, or server/'s own dependency tree, through
    // its own runner.
    exclude: ['**/node_modules/**', '**/dist/**', '**/.git/**', 'e2e/**', 'server/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/main.tsx',
        'src/vite-env.d.ts',
        'src/test/**',
        'src/**/*.d.ts',
      ],
    },
  },
})
