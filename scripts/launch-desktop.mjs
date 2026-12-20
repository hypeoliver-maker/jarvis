// Starts J.A.R.V.I.S. as a desktop app and returns at once (the app keeps running on its own). This is what the desktop
// shortcut / start.bat run, through launch-desktop.vbs so no console window ever appears.
//
//   node scripts/launch-desktop.mjs
//
// It rebuilds the web app first ONLY when something in src/ (or the build config) is newer than dist/, so a normal start is
// instant and an edit is picked up automatically. Exit code 0 = started, 1 = the build failed (details in launch-error.log).

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electronPath from 'electron'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dist = path.join(root, 'dist', 'index.html')
const log = path.join(root, 'launch-error.log')

function newest(target) {
  let stat
  try {
    stat = fs.statSync(target)
  } catch {
    return 0
  }
  if (!stat.isDirectory()) return stat.mtimeMs
  return fs.readdirSync(target).reduce((m, name) => Math.max(m, newest(path.join(target, name))), stat.mtimeMs)
}

const sources = ['src', 'public', 'index.html', 'vite.config.js', 'package.json'].map((p) => newest(path.join(root, p)))
const stale = !fs.existsSync(dist) || Math.max(...sources) > fs.statSync(dist).mtimeMs

if (stale) {
  const build = spawnSync(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'build'], { cwd: root, encoding: 'utf8', windowsHide: true })
  if (build.status !== 0) {
    fs.writeFileSync(log, `${new Date().toISOString()}  vite build failed (exit ${build.status})\n\n${build.stdout ?? ''}\n${build.stderr ?? ''}`)
    process.exit(1)
  }
  fs.rmSync(log, { force: true })
}

// Detached with no stdio: closing this launcher (or a console) never closes the app.
spawn(electronPath, [root], { cwd: root, detached: true, stdio: 'ignore' }).unref()
