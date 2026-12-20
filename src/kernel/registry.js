import { isLevel, LEVELS } from './authority.js'
import { assertSchema } from './schema.js'

// The tool registry: the host registers operations here; a model can only ever REQUEST one by name. One registration is one atomic
// operation with exactly one authority level (Kernel Decision #2), declared here and frozen. A handler is reachable only through
// handlerOf(), which only the action gate imports (an architecture test enforces that): nothing else in the kernel can run one.
//
// Vocabulary (kept generic on purpose; the kernel names no real platform): a `platform` is the external system or domain an operation
// touches, a `capability` is what the operation does there. Together they name it (`platform.capability`), and a permission rule can
// target the platform as a whole, one capability, or one capability within a scope (see permissions.js).

const ID = /^[a-z][a-z0-9_-]*$/
const EMPTY_PARAMS = { type: 'object', properties: {} }
const HANDLERS = new WeakMap() // registry -> Map(name -> { run, scope })

const clone = (value) => JSON.parse(JSON.stringify(value))
const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(deepFreeze)
  }
  return value
}

/**
 * @typedef {Object} ToolDefinition
 * @property {string} platform     lower-case id of the external system or domain the operation touches
 * @property {string} capability   lower-case id of what it does there; unique within the platform
 * @property {'read'|'analyze'|'ask'|'execute'} authority  its ONE static authority level
 * @property {string} [description]  what the model is told the tool does
 * @property {object} [params]     JSON-Schema subset for the arguments (an object; unknown properties are always refused)
 * @property {(args: object, ctx: object) => any} run  the handler: runs only after the action gate allowed the call
 * @property {(args: object) => Record<string, string|number|boolean>} [scope]  pure: which attributes of the arguments a permission
 *   rule can be scoped by (for example a recipient); values are compared exactly, so return normalized identifiers
 */

export function createToolRegistry() {
  const tools = new Map()
  const handlers = new Map()

  const registry = {
    /** @param {ToolDefinition} def @returns the frozen descriptor (never the handler) */
    register(def) {
      const fail = (message) => {
        throw new TypeError(`register: ${message}`)
      }
      if (!def || typeof def !== 'object') fail('a tool definition is required')
      const { platform, capability, authority, description = '', params = EMPTY_PARAMS, run, scope } = def
      if (typeof platform !== 'string' || !ID.test(platform)) fail('platform must be a lower-case id (letters, digits, - and _)')
      if (typeof capability !== 'string' || !ID.test(capability)) fail('capability must be a lower-case id (letters, digits, - and _)')
      if (!isLevel(authority)) fail(`authority must be exactly one of ${Object.values(LEVELS).join(', ')}`)
      if (typeof description !== 'string') fail('description must be a string')
      if (typeof run !== 'function') fail('run must be a function')
      if (scope !== undefined && typeof scope !== 'function') fail('scope must be a function')
      const name = `${platform}.${capability}`
      if (tools.has(name)) fail(`"${name}" is already registered`)
      assertSchema(params, `${name}.params`)
      const descriptor = deepFreeze({ name, platform, capability, authority, description, params: clone(params) })
      tools.set(name, descriptor)
      handlers.set(name, Object.freeze({ run, scope }))
      return descriptor
    },
    get: (name) => tools.get(name),
    has: (name) => tools.has(name),
    list: () => [...tools.values()],
    /** What a model is shown: name, description, parameters. Never the authority level or the handler. */
    describe(names) {
      const picked =
        names === undefined
          ? [...tools.values()]
          : names.map((name) => {
              const tool = tools.get(name)
              if (!tool) throw new Error(`describe: unknown tool "${name}"`)
              return tool
            })
      return picked.map(({ name, description, params }) => ({ name, description, params: clone(params) }))
    },
  }
  Object.freeze(registry)
  HANDLERS.set(registry, handlers)
  return registry
}

/** The handler and scope function of a registered operation. Imported by the action gate only. */
export const handlerOf = (registry, name) => HANDLERS.get(registry)?.get(name)
