import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { traceMiddleware } from './server/trace.js'

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'local-traceroute',
      configureServer(server) {
        server.middlewares.use(traceMiddleware)
      },
      configurePreviewServer(server) {
        server.middlewares.use(traceMiddleware)
      },
    },
  ],
  server: { host: '127.0.0.1', port: 5173 },
})
