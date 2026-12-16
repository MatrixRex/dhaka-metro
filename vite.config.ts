import { defineConfig } from 'vite'
export default defineConfig({
  base: './',
  // Three r182 assumes GPUShaderStage exists whenever self does. On a plain
  // HTTP origin, use its own constant fallback without changing browser globals.
  plugins: [
    {
      name: 'three-insecure-context',
      enforce: 'pre',
      transform(code, id) {
        if (!id.replaceAll('\\', '/').endsWith('/three/build/three.webgpu.js')) return
        return code.replace(
          "typeof self !== 'undefined' ) ? self.GPUShaderStage",
          "typeof self !== 'undefined' && self.GPUShaderStage ) ? self.GPUShaderStage",
        )
      },
    },
  ],
  optimizeDeps: { exclude: ['three', 'three/webgpu', 'three/tsl'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
})
