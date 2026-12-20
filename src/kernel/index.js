// The J.A.R.V.I.S. kernel (Phase 1): the authority layer between models and actions. This is its whole public surface.
//
//   const registry = createToolRegistry()          // the host registers operations, each with ONE static authority level
//   const { admin, policy } = createPermissions()  // admin = the user's handle (keep it); policy = the kernel's (pass it on)
//   const kernel = createKernel({ registry, policy })
//   await kernel.run({ agent, provider, input })   // a model can only REQUEST; the action gate decides and records
//
// Providers (adapters for a local or cloud model) implement the model port in model.js and live outside this folder. Nothing here
// imports React, the DOM, storage, the network or any other part of the app, and nothing in the app imports the kernel yet.

export { LEVELS, VERDICTS, defaultVerdict } from './authority.js'
export { createEventLog, EVENT_TYPES, EventLogError } from './events.js'
export { createKernel } from './kernel.js'
export { assertProvider, normalizeResponse } from './model.js'
export { createPermissions, PermissionError } from './permissions.js'
export { createToolRegistry } from './registry.js'
