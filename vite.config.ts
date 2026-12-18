import { defineConfig } from 'vite'
export default defineConfig({
  base: './',
  optimizeDeps: { exclude: ['three'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
})
