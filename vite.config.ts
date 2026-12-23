import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * The security headers Vercel sends (vercel.json), applied to `vite preview` too, so the production CSP
 * can be tried locally on a build. The dev server stays without them (its HMR runtime is inline script).
 */
function vercelHeaders(): Record<string, string> {
  const cfg = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')) as {
    headers?: { source: string; headers: { key: string; value: string }[] }[]
  }
  const all = cfg.headers?.find((h) => h.source === '/(.*)')?.headers ?? []
  return Object.fromEntries(all.map((h) => [h.key, h.value]))
}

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
  preview: { headers: vercelHeaders() },
})
