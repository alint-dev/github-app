import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'

import { resolve } from 'pathe'
import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    emptyOutDir: true,
    outDir: resolve(import.meta.dirname, 'dist/web'),
  },
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': resolve(import.meta.dirname, 'web/src'),
    },
  },
  root: resolve(import.meta.dirname, 'web'),
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/auth': 'http://localhost:3000',
      '/healthz': 'http://localhost:3000',
      '/setup/callback': 'http://localhost:3000',
      '/webhooks': 'http://localhost:3000',
    },
  },
})
