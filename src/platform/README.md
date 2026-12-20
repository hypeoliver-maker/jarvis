# platform/ - the seam between JARVIS and its runtime

`core/` (logic) and `app/` (React UI) only talk to the outside world through the object exported by
`platform/index.js`. Today that is the browser adapter; a desktop shell needs a second adapter with the same shape.

> **Electron is implemented** (`electron.js`, main process in `/electron`). The Tauri column below is the plan for a second desktop adapter.

| Capability | Browser adapter | Tauri | Electron |
| --- | --- | --- | --- |
| `storage` (sync get/set/remove/keys) | `localStorage` (memory fallback) | `tauri-plugin-store`, hydrated into an in-memory cache during `init()` | `electron-store` via preload, same hydrate-then-sync pattern |
| `http.url(service, path)` / `http.fetch` | dev-server proxy paths (`/api/...`), global `fetch` | direct upstream URLs + `@tauri-apps/plugin-http` (no CORS); add the headers from `routes.js` natively | direct upstream URLs from the main process (`net.fetch`) or a preload bridge |
| `files.pickFiles / readFile / saveFile` | hidden `<input type=file>`, `File.arrayBuffer()`, Blob download | `plugin-dialog` + `plugin-fs` | `dialog.showOpenDialog` / `showSaveDialog` + `fs` |
| `openExternal(url)` | `window.open(..., 'noopener')` | `plugin-shell` `open` | `shell.openExternal` |
| API keys | plain `storage` (localStorage) | OS keychain (`keyring` crate) behind the same `storage` keys | `safeStorage` / keytar |

## Adding a desktop adapter
1. Create it (see `electron.js`) as a factory returning an object shaped like `browser` (`id`, `isDesktop: true`, `init`, `storage`, `http`, `files`, `openExternal`, and optionally `localApi`, `openDataFolder`, `window`, `app`, `storageLabel`).
2. `http.mode` must be `'direct'`: `url(service, path)` then resolves to the real upstream (see `routes.js`); the native side does the fetch and should enforce `matchUpstream()` from `routes.js`.
3. Select it in `index.js`. The React app, the import pipeline and every service work unchanged.

## Rules
- No `localStorage`, `window`, `document`, `navigator` or hard-coded `/api/...` outside this folder (a test enforces it).
- Service URLs come from `routes.js` only - the Vite dev proxy is generated from the same table.
- `core/` must stay free of React and the DOM so it can run in Node, in a desktop main process, and in tests.
