import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * Dev only: serves /api/plan-codes from an in-memory store (Vite doesn't run Vercel functions), admin
 * secret "dev". Codes vanish when the dev server restarts.
 */
function planCodesDev(): Plugin {
  return {
    name: 'plan-codes-dev',
    apply: 'serve',
    async configureServer(server) {
      const { handle, memoryStore } = await import('./api/plan-codes.ts')
      const store = memoryStore()
      server.middlewares.use('/api/plan-codes', (req, res) => {
        const chunks: Buffer[] = []
        req.on('data', (c: Buffer) => chunks.push(c))
        req.on('end', async () => {
          const r = await handle(
            new Request('http://localhost/api/plan-codes', {
              method: req.method,
              headers: req.headers as Record<string, string>,
              body: req.method === 'POST' ? Buffer.concat(chunks) : undefined,
            }),
            store,
            'dev'
          )
          res.statusCode = r.status
          res.setHeader('content-type', 'application/json')
          res.end(await r.text())
        })
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), planCodesDev()],
})
