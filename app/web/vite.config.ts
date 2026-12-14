import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { delimiter, resolve } from 'path'

const defaultP1WorkspaceBase = (() => {
  const envBase = process.env.SKYBOT_P1_WORKSPACE_BASE
  if (envBase && envBase.trim()) {
    const first = envBase.split(delimiter).map(s => s.trim()).find(Boolean)
    if (first) return first
  }
  return resolve(__dirname, '..', '..', 'workspaces')
})()

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  define: {
    __SKYBOT_DEFAULT_WORKSPACE_BASE__: JSON.stringify(defaultP1WorkspaceBase),
  },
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
