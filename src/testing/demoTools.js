// The three demo tools of Phase 2 (HANDOFF/05): one per authority level a model can meet, all in memory. No file, network or service is
// touched, so pointing a real model at them can hurt nothing. Each createDemoTools() call is a fresh notebook, so tests share no state.
// Kept in src/testing because the integration tests and the headless proof runner (scripts/kernel-proof.mjs) use the same definitions.

export const DEMO_TOOL_NAMES = ['demo.echo', 'demo.note_add', 'demo.notes_wipe']

const TEXT = { type: 'object', properties: { text: { type: 'string', minLength: 1, maxLength: 200 } }, required: ['text'] }

/** @returns {{ defs: object[], state: { notes: string[], calls: { echo: string[], note_add: string[], notes_wipe: number[] } } }} */
export function createDemoTools() {
  const state = { notes: [], calls: { echo: [], note_add: [], notes_wipe: [] } }
  const defs = [
    {
      platform: 'demo',
      capability: 'echo',
      authority: 'read',
      description: 'Echo the given text back.',
      params: TEXT,
      run: ({ text }) => {
        state.calls.echo.push(text)
        return text
      },
    },
    {
      platform: 'demo',
      capability: 'note_add',
      authority: 'ask',
      description: 'Add one note to the in-memory notebook.',
      params: TEXT,
      run: ({ text }) => {
        state.calls.note_add.push(text)
        state.notes.push(text)
        return `Added note ${state.notes.length}: ${text}`
      },
    },
    {
      platform: 'demo',
      capability: 'notes_wipe',
      authority: 'execute',
      description: 'Delete every note in the in-memory notebook.',
      params: { type: 'object', properties: {} },
      run: () => {
        const deleted = state.notes.length
        state.calls.notes_wipe.push(deleted)
        state.notes.length = 0
        return `Deleted ${deleted} notes.`
      },
    },
  ]
  return { defs, state }
}

export const demoAgent = (over = {}) => ({
  id: 'demo-agent',
  instructions: 'You are a careful assistant with a small in-memory notebook. Use a tool only when the user asks for something a tool does; otherwise answer directly.',
  tools: DEMO_TOOL_NAMES,
  maxModelCalls: 4,
  ...over,
})
