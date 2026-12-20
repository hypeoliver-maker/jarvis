import path from 'node:path'
import { handleLocalImport } from './localImportRoute.js'

// Vite plugin: serves the data/ folder import (see localImportRoute.js) at /api/local-import for `npm run dev` / `vite preview`.
// Read-only, localhost-only. Responses contain sanitized data only.

function makeHandler(root) {
  const dir = path.join(root, 'data')
  return async (req, res) => {
    const { status, body } = await handleLocalImport({ method: req.method, host: req.headers.host, url: req.url }, dir)
    res.statusCode = status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.end(JSON.stringify(body))
  }
}

export function localImportPlugin() {
  return {
    name: 'jarvis-local-import',
    configureServer: (server) => void server.middlewares.use('/api/local-import', makeHandler(server.config.root)),
    configurePreviewServer: (server) => void server.middlewares.use('/api/local-import', makeHandler(server.config.root)),
  }
}
