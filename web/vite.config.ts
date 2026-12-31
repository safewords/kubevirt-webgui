import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath, URL } from 'node:url'

const backend = process.env.KVE_BACKEND ?? 'http://127.0.0.1:8006'

/**
 * With `AUTH_REQUIRED` (the default) the server gives nothing to a visitor who
 * has not signed in, but Vite serves the app itself. So ask the server first,
 * and where it refuses show the server's own sign-in page.
 */
function signInFirst(): Plugin {
  return {
    name: 'kve-sign-in-first',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        if (request.method !== 'GET' || !request.headers.accept?.includes('text/html')) return next()
        try {
          const headers = { accept: 'text/html', cookie: request.headers.cookie ?? '' }
          const asset = await fetch(`${backend}/plugins/`, { headers })
          if (asset.status !== 401) return next()
          const page = await fetch(new URL(request.url ?? '/', backend), { headers })
          response.writeHead(page.status, Object.fromEntries(page.headers)).end(await page.text())
        } catch {
          next() // no server yet: the app says so
        }
      })
    },
  }
}

export default defineConfig({
  plugins: [signInFirst(), vue(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
    // Reachable from the LAN by IP or hostname; every visitor still signs in
    // with their own cluster token.
    host: process.env.KVE_HOST ?? '0.0.0.0',
    allowedHosts: true,
    proxy: {
      '/ws': { target: backend, ws: true, changeOrigin: false },
      // The server compares Origin with Host, as for the sockets.
      '/auth': { target: backend, changeOrigin: false },
      '/healthz': backend,
      '/plugins': backend,
    },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
})
