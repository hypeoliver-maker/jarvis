import { createReadStream } from 'node:fs'
import path from 'node:path'
import { handleSttModelRequest } from './sttModelRoute.js'

// Vite plugin: serves locally downloaded speech-to-text model files (see sttModelRoute.js) at /api/stt-models for `npm run dev` /
// `vite preview`. Read-only, local disk only - nothing here ever reaches the network.

function makeHandler(root) {
  const dir = path.join(root, 'models', 'stt')
  return async (req, res) => {
    const result = await handleSttModelRequest({ method: req.method, url: req.url }, dir)
    if (result.kind === 'file') {
      res.statusCode = 200
      res.setHeader('Content-Type', result.contentType)
      res.setHeader('Cache-Control', 'no-store') // models can be re-downloaded/replaced; never serve a stale cached copy
      res.setHeader('X-Content-Type-Options', 'nosniff')
      createReadStream(result.path).on('error', () => res.end()).pipe(res)
      return
    }
    res.statusCode = result.status
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.end(JSON.stringify(result.body))
  }
}

export function sttModelPlugin() {
  return {
    name: 'jarvis-stt-models',
    configureServer: (server) => void server.middlewares.use('/api/stt-models', makeHandler(server.config.root)),
    configurePreviewServer: (server) => void server.middlewares.use('/api/stt-models', makeHandler(server.config.root)),
  }
}
