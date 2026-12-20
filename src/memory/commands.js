// A terminal-style command surface for the user's OWN direct writes to memory (Phase 3.2, HANDOFF/05, write path 1: an explicit user
// command through trusted code - never a proposal, never something that waits for approval, because it is the user's own hand at the
// keyboard). English and Danish keywords, matching the rest of the terminal (src/core/terminal/commands.js and viewCommand.js).
//
// Not wired into the production terminal yet (decision D7): a later, separately gated step adapts this to whatever shape
// src/core/terminal/commands.js wants by then. Until it exists, "forget" resolves a query the same way viewCommand.js's findAccount
// resolves an account name - by asking, rather than guessing, when more than one thing matches.

const REMEMBER = /^(?:remember|husk)(?:\s+(?:that|at))?\s+(.+)$/i
const FORGET = /^(?:forget|glem)\s+(.+)$/i

/**
 * @param {string} input
 * @returns {{ op: 'remember', text: string } | { op: 'forget', query: string } | null}
 */
export function parseMemoryCommand(input) {
  const text = typeof input === 'string' ? input.trim() : ''
  if (!text) return null
  const remember = REMEMBER.exec(text)
  if (remember) {
    const words = remember[1].trim()
    return words ? { op: 'remember', text: words } : null
  }
  const forget = FORGET.exec(text)
  if (forget) {
    const query = forget[1].trim()
    return query ? { op: 'forget', query } : null
  }
  return null
}

/**
 * Carries out a parsed command against the user's OWN admin handle (never a model's - a model never sees `admin`, only the tools of
 * tools.js). "remember" writes the item directly. "forget" looks for exactly one active item whose words contain the query; none or
 * more than one is reported instead of guessed.
 * @param {ReturnType<typeof parseMemoryCommand>} parsed
 * @param {object} admin the handle from service.js's createMemory()
 * @returns {Promise<{ text: string }>}
 */
export async function runMemoryCommand(parsed, admin) {
  if (!parsed) return { text: 'Not a memory command.' }

  if (parsed.op === 'remember') {
    try {
      await admin.remember({ namespace: 'general', kind: 'fact', text: parsed.text })
      return { text: `Remembered: ${parsed.text}` }
    } catch (e) {
      return { text: e?.message ?? 'That could not be remembered.' }
    }
  }

  const q = parsed.query.toLowerCase()
  const matches = admin.items({ status: 'active' }).filter((item) => item.text.toLowerCase().includes(q))
  if (!matches.length) return { text: `I don't have anything like "${parsed.query}".` }
  if (matches.length > 1) return { text: `More than one matches "${parsed.query}": ${matches.map((item) => `"${item.text}"`).join(', ')}. Be more specific.` }
  await admin.forget({ id: matches[0].id, rev: matches[0].rev })
  return { text: `Forgot: ${matches[0].text}` }
}
