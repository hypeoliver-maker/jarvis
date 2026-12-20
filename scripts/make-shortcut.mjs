// Makes a J.A.R.V.I.S. shortcut with the app icon that starts the desktop app - no console window, no browser.
//
//   npm run desktop:shortcut                  a shortcut on your Desktop
//   npm run desktop:shortcut -- --start-menu  ...and one in the Start menu (so you can search for it and pin it to the taskbar)
//
// Uses build/icon.ico (make it with `npm run desktop:icons`). Re-running just replaces the shortcut. Delete the shortcut to remove it.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const icon = path.join(root, 'build', 'icon.ico')
const launcher = path.join(root, 'scripts', 'launch-desktop.vbs')

if (process.platform !== 'win32') {
  console.error('This makes a Windows shortcut. On other systems use `npm run desktop:dist` for a real installer/bundle.')
  process.exit(1)
}
if (!fs.existsSync(icon)) {
  console.error('build/icon.ico is missing - run `npm run desktop:icons` first.')
  process.exit(1)
}

// Values go in through the environment, so no quoting or backslash escaping can go wrong.
const ps = `
$shell = New-Object -ComObject WScript.Shell
$where = @([Environment]::GetFolderPath('Desktop'))
if ($env:JARVIS_START_MENU -eq '1') { $where += [Environment]::GetFolderPath('Programs') }
foreach ($dir in $where) {
  $lnk = Join-Path $dir 'J.A.R.V.I.S.lnk'
  $s = $shell.CreateShortcut($lnk)
  $s.TargetPath = Join-Path $env:WINDIR 'System32\\wscript.exe'
  $s.Arguments = '//B //Nologo "' + $env:JARVIS_LAUNCHER + '"'
  $s.WorkingDirectory = $env:JARVIS_ROOT
  $s.IconLocation = $env:JARVIS_ICON + ',0'
  $s.Description = 'J.A.R.V.I.S. - portfolio dashboard'
  $s.Save()
  Write-Output $lnk
}`

const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
  encoding: 'utf8',
  env: { ...process.env, JARVIS_ROOT: root, JARVIS_ICON: icon, JARVIS_LAUNCHER: launcher, JARVIS_START_MENU: process.argv.includes('--start-menu') ? '1' : '0' },
})
if (run.status !== 0) {
  console.error(run.stderr || run.stdout || 'Could not create the shortcut.')
  process.exit(1)
}
console.log(`Shortcut created:\n${run.stdout.trim()}`)
