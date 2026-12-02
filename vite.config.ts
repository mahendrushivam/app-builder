import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    rollupOptions: {
      output: {
        // Stable vendor code in its own long-cacheable chunks; the editor and
        // charts stay lazy (loaded only by the Scripts / Downloads / Analytics views).
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return 'vendor-react'
          if (id.includes('@tanstack')) return 'vendor-query'
          if (/node_modules\/(i18next|react-i18next)\//.test(id)) return 'vendor-i18n'
          if (/@codemirror|@lezer|node_modules\/codemirror\//.test(id)) return 'editor'
          if (/recharts|d3-|victory-vendor/.test(id)) return 'charts'
          return undefined
        },
      },
    },
  },
  optimizeDeps: {
    // Lazy-loaded (Scripts tab / charts): pre-bundle at dev-server start so
    // opening them doesn't trigger a mid-session dependency re-optimization
    // and full page reload.
    include: [
      'codemirror',
      '@codemirror/state',
      '@codemirror/view',
      '@codemirror/commands',
      '@codemirror/language',
      '@codemirror/lang-python',
      '@codemirror/lang-javascript',
      '@lezer/highlight',
      'recharts',
    ],
  },
})
