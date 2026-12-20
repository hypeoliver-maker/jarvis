import { platform } from '../../platform/index.js'

// The desktop app's title bar. The window is frameless: this strip is the drag handle, and the operating system draws the
// minimise / maximise / close buttons over its right-hand end in HUD colours (Electron "titleBarOverlay"), so Windows snap layouts,
// keyboard shortcuts and accessibility keep working. On macOS the traffic lights sit at the left, so the title makes room for them.
// It sits above every dialog and overlay (z-100) so the window can always be dragged. Renders nothing in a browser.
export default function TitleBar() {
  const w = platform.window
  if (!w) return null
  const mac = w.os === 'darwin'
  return (
    <header data-titlebar className="titlebar fixed inset-x-0 top-0 z-[100] flex select-none items-center border-b border-arc/15 bg-[#050b13]" style={{ height: w.titleBarHeight }}>
      <div className="flex items-center gap-2.5 text-[11px] uppercase tracking-[0.32em] text-arc" style={{ paddingLeft: mac ? 84 : 14 }}>
        <span className="h-2 w-2 rounded-full bg-arc shadow-[0_0_10px_var(--color-arc)]" aria-hidden />
        <span className="glow-text">J.A.R.V.I.S.</span>
        {platform.app?.version && <span className="tracking-widest text-ink-dim">v{platform.app.version}</span>}
      </div>
    </header>
  )
}
