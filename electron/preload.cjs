'use strict'
// Runs in the sandboxed renderer before the page, with access to a tiny slice of Electron. It exposes ONE object, window.jarvisNative,
// whose methods are thin wrappers over IPC. All real work (network, files, dialogs, encryption) happens in the main process, which
// validates every request - the page itself has no Node.js and no direct access to the file system or the network stack.
const { contextBridge, ipcRenderer } = require('electron')

const info = ipcRenderer.sendSync('app:info')
let seq = 0

contextBridge.exposeInMainWorld('jarvisNative', {
  version: 1,
  info, // { name, version, os, titleBarHeight, dataFolder, packaged }

  // Persistent store: hydrated synchronously once, then written through.
  storage: {
    snapshot: ipcRenderer.sendSync('store:snapshot'),
    set: (k, v) => ipcRenderer.send('store:set', String(k), String(v)),
    remove: (k) => ipcRenderer.send('store:remove', String(k)),
  },

  // Append-only line collections (electron/records.mjs): the store for logs and memory. Every method answers an envelope,
  // { ok: true, value } or { ok: false, code, message }, and the main process checks every argument itself.
  records: {
    append: (collection, line) => ipcRenderer.invoke('records:append', collection, line),
    readAll: (collection) => ipcRenderer.invoke('records:read', collection),
    rewrite: (collection, lines) => ipcRenderer.invoke('records:rewrite', collection, lines),
    remove: (collection) => ipcRenderer.invoke('records:remove', collection),
    size: (collection) => ipcRenderer.invoke('records:size', collection),
    list: (prefix) => ipcRenderer.invoke('records:list', prefix),
  },

  // HTTP for the market-data services. No CORS in the main process; only known hosts are reachable (see electron/httpPolicy.mjs).
  http: {
    nextId: () => `${Date.now()}-${++seq}`,
    request: (req) => ipcRenderer.invoke('http:request', req),
    abort: (id) => ipcRenderer.send('http:abort', id),
    // Same request, answered piece by piece: onEvent gets { head } | { chunk } | { done } | { error } for this request id only.
    // Returns a function that stops listening.
    stream: (req, onEvent) => {
      const listener = (_e, msg) => msg?.id === req.id && onEvent(msg)
      ipcRenderer.on('http:stream-event', listener)
      ipcRenderer.send('http:stream', req)
      return () => ipcRenderer.removeListener('http:stream-event', listener)
    },
  },

  files: {
    open: (opts) => ipcRenderer.invoke('files:open', opts), // -> [{ name, size, data: Uint8Array }]
    save: (name, text) => ipcRenderer.invoke('files:save', { name, text }), // -> { saved: boolean }
  },

  openExternal: (url) => ipcRenderer.invoke('shell:open', String(url)),
  openDataFolder: () => ipcRenderer.invoke('shell:open-data'),

  // Local speech-to-text model: the model FILES themselves are served same-origin at /api/stt-models (an ordinary fetch, no IPC
  // needed - see electron/main.mjs's protocol handler); this is only the one privileged action a renderer cannot do itself: fetching
  // the weights from huggingface.co the first time. `onProgress` returns an unsubscribe function.
  stt: {
    models: () => ipcRenderer.invoke('stt:models'),
    download: (modelId) => ipcRenderer.invoke('stt:download', modelId),
    onProgress: (cb) => {
      const listener = (_e, p) => cb(p)
      ipcRenderer.on('stt:download-progress', listener)
      return () => ipcRenderer.removeListener('stt:download-progress', listener)
    },
  },
})
