// `npm run desktop:dev` - the desktop app with hot reload: starts the Vite dev server (unless one is already running on :5173),
// waits for it, then opens Electron pointed at it. Closing the app window stops the dev server it started.

import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const URL_ = 'http://localhost:5173'

const up = () => fetch(URL_, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false)

let vite = null
if (await up()) {
  console.log(`Using the dev server already running at ${URL_}`)
} else {
  console.log('Starting the Vite dev server...')
  vite = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), '--port', '5173', '--strictPort'], { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] })
  vite.on('exit', (code) => code && (console.error(`Vite exited with code ${code}`), process.exit(code)))
  for (let i = 0; i < 60 && !(await up()); i++) await new Promise((r) => setTimeout(r, 500))
  if (!(await up())) {
    console.error('The dev server did not start in 30 s.')
    vite.kill()
    process.exit(1)
  }
}

console.log('Opening J.A.R.V.I.S. (Ctrl+C here to stop; F12 opens dev tools in the app)')
const app = spawn(electronPath, ['.'], { cwd: root, stdio: 'inherit', env: { ...process.env, JARVIS_DEV_URL: URL_ } })
const stop = (code = 0) => {
  vite?.kill()
  process.exit(code)
}
app.on('exit', (code) => stop(code ?? 0))
process.on('SIGINT', () => (app.kill(), stop(0)))
