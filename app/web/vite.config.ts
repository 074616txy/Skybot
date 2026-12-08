import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'path'

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: { '@': resolve(__dirname, 'src') },
  },
  server: {
    proxy: {
      '/api':          { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/models':       { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/chat':         { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/bots':         { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/sessions':     { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/projects':     { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/groups':       { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/approvals':    { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/inbox':        { target: 'http://127.0.0.1:8000', changeOrigin: true },
      '/local-agents': { target: 'http://127.0.0.1:8000', changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    minify: false,
    sourcemap: false,
  },
  base: '/ui/static/',
})
