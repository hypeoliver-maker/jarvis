// Makes the app icon files from ONE source image:
//
//   build/icon.png   1024 px master (electron-builder makes the installer/exe icon from it; the app window uses it)
//   build/icon.ico   multi-size Windows icon (desktop shortcut, taskbar, the exe)
//   public/favicon.svg   the web build's tab icon (only when the source is the SVG)
//
// The source is, in this order:
//   1. build/custom-icon.png   YOUR icon: a square PNG, 256 px or larger (512+ recommended, transparent background looks best)
//   2. build/icon.svg          the built-in J.A.R.V.I.S. icon
//
//   npm run desktop:icons
//
// then `npm run desktop:shortcut` to refresh the shortcut, or `npm run desktop:dist` to bake it into the packaged exe.

import { app, BrowserWindow, nativeImage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildIco } from './ico.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const build = (f) => path.join(root, 'build', f)
const SIZE = 1024
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256]

// Renders the SVG with a real browser engine. A hidden window does not paint, so capture from a frameless window that is
// visible for a moment (about a second).
async function renderSvg() {
  const svg = fs.readFileSync(build('icon.svg'), 'utf8')
  const html = `<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden">${svg.replace('<svg ', `<svg style="width:${SIZE}px;height:${SIZE}px;display:block" `)}</body></html>`
  const win = new BrowserWindow({ width: SIZE, height: SIZE, x: 0, y: 0, show: true, frame: false, transparent: true, skipTaskbar: true, focusable: false, resizable: false, useContentSize: true })
  win.setContentSize(SIZE, SIZE)
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
  await new Promise((r) => setTimeout(r, 1200))
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: SIZE, height: SIZE })
  win.destroy()
  return image
}

function loadCustom() {
  const image = nativeImage.createFromPath(build('custom-icon.png'))
  const { width, height } = image.getSize()
  if (image.isEmpty()) throw new Error('build/custom-icon.png is not a readable PNG.')
  if (width !== height) throw new Error(`build/custom-icon.png must be square (it is ${width}x${height}).`)
  if (width < 256) throw new Error(`build/custom-icon.png is ${width}px - use at least 256 (512 or more is better).`)
  return image
}

// NB: no top-level `await app.whenReady()` - with an ES-module entry Electron waits for the module to finish before it emits 'ready'.
async function main() {
  const custom = fs.existsSync(build('custom-icon.png'))
  const master = custom ? loadCustom() : await renderSvg()

  const png = master.getSize().width > SIZE ? master.resize({ width: SIZE, height: SIZE, quality: 'best' }) : master
  fs.writeFileSync(build('icon.png'), png.toPNG())
  fs.writeFileSync(build('icon.ico'), buildIco(ICO_SIZES.map((size) => ({ size, png: master.resize({ width: size, height: size, quality: 'best' }).toPNG() }))))
  if (!custom) {
    fs.mkdirSync(path.join(root, 'public'), { recursive: true })
    fs.copyFileSync(build('icon.svg'), path.join(root, 'public', 'favicon.svg'))
  }
  console.log(`icon source: ${custom ? 'build/custom-icon.png (yours)' : 'build/icon.svg (built-in)'}`)
  console.log(`build/icon.png  ${fs.statSync(build('icon.png')).size} bytes`)
  console.log(`build/icon.ico  ${fs.statSync(build('icon.ico')).size} bytes  (${ICO_SIZES.join(', ')} px)`)
  app.quit()
}

app.whenReady().then(main).catch((e) => (console.error(e.message ?? e), app.exit(1)))
