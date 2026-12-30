import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  Object.assign(process.env, loadEnv(mode, process.cwd(), ''))

  return {
    plugins: [
      react(),
      {
        name: 'local-football-api',
        configureServer(server) {
          const sharedValues = new Map<string, string>()

          const sendJson = (res: any, status: number, body: unknown) => {
            res.statusCode = status
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify(body))
          }

          server.middlewares.use(async (req, res, next) => {
            const url = new URL(req.url || '/', 'http://localhost')
            if (url.pathname === '/api/db') {
              try {
                if (req.method === 'GET') {
                  const key = url.searchParams.get('key')
                  if (!key) return sendJson(res, 400, { error: 'Invalid key.' })
                  return sendJson(res, 200, { key, value: sharedValues.get(key) ?? null })
                }
                if (req.method !== 'POST') return sendJson(res, 405, { error: 'Method not allowed.' })

                const chunks: Buffer[] = []
                for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
                const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
                if (body.action === 'set' && typeof body.key === 'string' && typeof body.value === 'string') {
                  sharedValues.set(body.key, body.value)
                  return sendJson(res, 200, { ok: true, key: body.key })
                }
                if (body.action === 'delete' && typeof body.key === 'string') {
                  sharedValues.delete(body.key)
                  return sendJson(res, 200, { ok: true, deleted: body.key })
                }
                return sendJson(res, 400, { error: 'Invalid prediction-storage action.' })
              } catch (error) {
                const message = error instanceof Error ? error.message : 'Local prediction storage failed.'
                return sendJson(res, 400, { error: message })
              }
            }
            if (url.pathname !== '/api/espn') return next()

            try {
              const { default: handler } = await server.ssrLoadModule('/api/espn.ts')
              const response = {
                setHeader: (name: string, value: string) => res.setHeader(name, value),
                status(code: number) {
                  res.statusCode = code
                  return response
                },
                json(body: unknown) {
                  res.setHeader('Content-Type', 'application/json')
                  res.end(JSON.stringify(body))
                  return response
                },
              }
              await handler({
                method: req.method,
                query: Object.fromEntries(url.searchParams.entries()),
              }, response)
            } catch (error) {
              next(error)
            }
          })
        },
      },
    ],
  }
})
