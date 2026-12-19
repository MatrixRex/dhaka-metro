import { defineConfig } from 'vite'
import { editorPlugin } from './tools/studio/vite-editor-plugin'

export default defineConfig({
  base: './',
  plugins: [editorPlugin()],
  optimizeDeps: { exclude: ['three'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
})
