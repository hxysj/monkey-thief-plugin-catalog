import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  base: './',
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src/', import.meta.url)),
      '@sdk': fileURLToPath(new URL('./src/sdk/', import.meta.url))
    }
  },
  server: { port: Number(process.env.MT_PLUGIN_PORT) || 5181 }
})
