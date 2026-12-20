import { browser } from './browser.js'
import { createElectronAdapter } from './electron.js'

// The one place that decides which runtime we are in. Inside the desktop app the preload script has exposed window.jarvisNative;
// everywhere else (a browser, Node, tests) it is the browser adapter. To support another shell (Tauri, Capacitor), add an adapter
// with the same shape (see README.md) and select it here.
//
// Nothing outside src/platform may touch localStorage, window/document, or build service URLs by hand.
const native = typeof window !== 'undefined' ? window.jarvisNative : undefined
export const platform = native ? createElectronAdapter(native) : browser
export default platform
