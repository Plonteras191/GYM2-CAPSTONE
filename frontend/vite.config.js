import { createReadStream, statSync } from 'node:fs'
import { extname, join, sep } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const DATASET_TYPES = { '.gif': 'image/gif', '.jpg': 'image/jpeg', '.json': 'application/json' }

// The dev server lists public/ once and then relies on file watching. When the
// watcher stops, new exercise pictures are answered with index.html (200), so
// they stay blank. This reads them from disk on every request instead.
const exerciseMedia = () => ({
  name: 'exercise-media',
  configureServer(server) {
    const root = join(server.config.publicDir, 'dataset')
    server.middlewares.use('/dataset', (req, res, next) => {
      let file
      try {
        file = join(root, decodeURIComponent(req.url.split('?')[0]))
      } catch {
        return next()
      }
      const type = DATASET_TYPES[extname(file).toLowerCase()]
      if (!type || !file.startsWith(root + sep)) return next()
      const stats = statSync(file, { throwIfNoEntry: false })
      if (!stats?.isFile()) {
        res.statusCode = 404
        return res.end()
      }
      res.setHeader('Content-Type', type)
      res.setHeader('Content-Length', stats.size)
      res.setHeader('Cache-Control', 'no-cache')
      if (req.method === 'HEAD') return res.end()
      createReadStream(file).on('error', () => res.destroy()).pipe(res)
    })
  },
})

export default defineConfig({
  server: {
    host: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
      '/profiles': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
      '/faces': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
  plugins: [
    react(),
    exerciseMedia(),
    tailwindcss(),
  ],
})