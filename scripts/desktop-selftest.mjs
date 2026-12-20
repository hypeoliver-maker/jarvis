// `npm run desktop:selftest [-- <path to a packaged JARVIS exe>]`
//
// Launches the desktop app HIDDEN against a scratch data folder (your real data is never touched), runs checks from inside the page,
// prints a report and exits 0 (all good) or 1. Uses the built app in dist/ (run `npm run build` first) or, if you pass a path, a packaged exe.
//   - the native bridge exists and the React app rendered, with the custom title bar
//   - a strict Content-Security-Policy is applied
//   - market data is fetched through the main process (a real Yahoo call) and an unknown host is refused
//   - the data-folder import endpoint answers, and the store persists
//   - the append-only records store (electron/records.mjs) works through the real IPC bridge

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const packaged = process.argv[2]
if (!packaged && !fs.existsSync(path.join(root, 'dist', 'index.html'))) {
  console.error('dist/ is missing: run "npm run build" first.')
  process.exit(2)
}

const child = spawn(packaged ?? electronPath, packaged ? [] : ['.'], { cwd: root, env: { ...process.env, JARVIS_SELFTEST: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
let out = ''
child.stdout.on('data', (d) => (out += d))
child.stderr.on('data', (d) => (out += d))
const timer = setTimeout(() => (console.error('Timed out after 60 s.'), child.kill(), process.exit(1)), 60_000)

child.on('exit', (code) => {
  clearTimeout(timer)
  const line = out.split('\n').find((l) => l.startsWith('SELFTEST '))
  if (!line) {
    console.error(out.trim() || 'No self-test output.')
    return process.exit(code || 1)
  }
  const report = JSON.parse(line.slice('SELFTEST '.length))
  const checks = [
    ['native bridge available', report.bridge],
    ['React app rendered', report.rendered],
    ['custom title bar present', report.titleBar],
    ['bundled font loaded (no network fonts)', report.font],
    ['strict Content-Security-Policy set', !!report.csp],
    ['market data via the main process (HTTP 200)', report.httpStatus === 200],
    ['unknown host refused', report.httpBlocked && report.httpBlocked !== 'NOT BLOCKED'],
    ['data-folder import endpoint answers', report.localImport],
    ['store persists to disk', report.persisted],
    ['append-only records round-trip through the main process (append, read, rewrite, refuse a bad name, list, remove)', report.records?.ok],
    ['runs as the desktop platform', report.platform === 'electron'],
    ['window opens and is on a display', report.window?.visible && report.window?.onADisplay],
  ]
  for (const [name, ok] of checks) console.log(`${ok ? '  PASS' : '  FAIL'}  ${name}`)
  console.log(`\n${JSON.stringify(report)}`)
  process.exit(checks.every(([, ok]) => ok) ? 0 : 1)
})
