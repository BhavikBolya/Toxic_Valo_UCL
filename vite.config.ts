import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  Object.assign(process.env, loadEnv(mode, process.cwd(), ''))

  return {
    plugins: [
      react(),
      {
        name: 'local-api',
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            const url = new URL(req.url || '/', 'http://localhost')
            const apiPath = url.pathname === '/api/espn' || url.pathname === '/api/auth' || url.pathname === '/api/db'
            if (!apiPath) return next()

            try {
              let body: unknown
              if (req.method === 'POST' && url.pathname !== '/api/espn') {
                const chunks: Buffer[] = []
                for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
                body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
              }
              const modulePath = url.pathname === '/api/espn' ? '/api/espn.ts' : `${url.pathname}.ts`
              const { default: handler } = await server.ssrLoadModule(modulePath)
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
                end() {
                  res.end()
                },
              }
              await handler({
                method: req.method,
                headers: req.headers,
                body,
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
