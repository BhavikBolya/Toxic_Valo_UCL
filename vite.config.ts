import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig(({ mode }) => {
  Object.assign(process.env, loadEnv(mode, process.cwd(), ''))

  return {
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('/node_modules/@firebase/firestore')) return 'firebase-firestore'
            if (id.includes('/node_modules/@firebase/auth')) return 'firebase-auth'
            if (id.includes('/node_modules/@firebase/')) return 'firebase-shared'
          },
        },
      },
    },
    plugins: [
      react(),
      {
        name: 'local-espn-api',
        configureServer(server) {
          server.middlewares.use(async (req, res, next) => {
            const url = new URL(req.url || '/', 'http://localhost')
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
