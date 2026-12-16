import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

const pluginId = process.env.MT_PLUGIN_ID
if (!pluginId) {
  throw new Error('MT_PLUGIN_ID is required')
}

const pluginRoot = fileURLToPath(
  new URL(`../plugins/${pluginId}/`, import.meta.url)
)
const sharedRoot = fileURLToPath(new URL('../shared/', import.meta.url))

export default defineConfig({
  root: pluginRoot,
  base: './',
  plugins: [vue()],
  resolve: {
    alias: {
      '@sdk': sharedRoot
    }
  },
  server: {
    port: Number(process.env.MT_PLUGIN_PORT) || 5178,
    strictPort: false,
    cors: true
  },
  build: {
    outDir: fileURLToPath(
      new URL(`../plugins/${pluginId}/dist/`, import.meta.url)
    ),
    emptyOutDir: true,
    rollupOptions: {
      input: fileURLToPath(
        new URL(`../plugins/${pluginId}/index.html`, import.meta.url)
      )
    }
  }
})
