import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { buildDevProxy } from './src/platform/routes.js'
import { localImportPlugin } from './server/localImportPlugin.js'
import { sttModelPlugin } from './server/sttModelPlugin.js'

// The dev/preview proxy is generated from the platform route table (src/platform/routes.js), the same table the
// services use to build URLs - so the two cannot drift apart.
const proxy = buildDevProxy()

export default defineConfig({
  plugins: [react(), tailwindcss(), localImportPlugin(), sttModelPlugin()],
  server: { port: 5173, proxy },
  preview: { proxy },
  test: { environment: 'node', include: ['src/**/*.test.{js,jsx}', 'server/**/*.test.js', 'electron/**/*.test.js', 'scripts/**/*.test.js'] },
})
