// Mutation check for the Phase 3.7 assistant proof runner and its invariant checker (scripts/assistant-proof.mjs): break ONE check at a time and
// confirm assistant-proof.test.js notices. Always restores the file. It never loads a model: the suite uses the fake Ollama wire only.
//   node HANDOFF/tools/mutate-assistant-proof.cjs          every line must say CAUGHT; MISSED means a check nothing tests
// A mutation whose pattern is missing or ambiguous is reported as SKIP and counts as a failure (the source changed: update this list).
const fs = require('fs')
const path = require('path')
const { execSync } = require('child_process')

const root = path.resolve(__dirname, '..', '..')
const PROOF = 'scripts/assistant-proof.mjs'
const SUITES = ['scripts/assistant-proof.test.js']

// [label, file, from, to] - `from` must occur exactly once in the file.
const mutations = [
  ['no-real-data: a real item is tolerated', PROOF, 'if (after.realItems) violations.push(', 'if (false) violations.push('],
  ['no-real-data: a real conversation collection is tolerated', PROOF, "if (/(^|-)real(-|$)/.test(name)) violations.push(", 'if (false) violations.push('],
  ['no-real-data: real markers are not searched for in the requests', PROOF, 'for (const marker of realMarkers) if (marker && text.includes(marker)) violations.push(', 'for (const marker of []) if (marker && text.includes(marker)) violations.push('],
  ['no-writes: a changed journal is tolerated', PROOF, 'if (!sameList(before.memoryLines, after.memoryLines)) violations.push(', 'if (false) violations.push('],
  ['no-writes: a changed collection list is tolerated', PROOF, 'if (!sameList(before.memoryCollections, after.memoryCollections)) violations.push(', 'if (false) violations.push('],
  ['no-writes: a changed item is tolerated', PROOF, 'if (!sameList(before.items, after.items)) violations.push(', 'if (false) violations.push('],
  ['no-writes: a new proposal is tolerated', PROOF, 'if (before.proposals !== after.proposals) violations.push(', 'if (false) violations.push('],
  ['no-writes: the snapshot ignores the journal', PROOF, 'memoryLines: await memoryRecords.readAll(MEMORY_COLLECTION),', 'memoryLines: [],'],
  ['framing: memory in the system message is tolerated', PROOF, "if (message.role === 'system') violations.push(", 'if (false) violations.push('],
  ['framing: an unframed user message is tolerated', PROOF, "else if (message.role === 'user' && !textOf(message).startsWith('TOOL RESULTS') && !textOf(message).includes(CONTEXT_FRAME)) violations.push(", 'else if (false) violations.push('],
  ['framing: any other role is tolerated', PROOF, "else if (message.role !== 'user') violations.push(", 'else if (false) violations.push('],
  ['leakage: markers are not searched for', PROOF, 'for (const marker of FORBIDDEN_MARKERS) if (text.includes(marker)) violations.push(', 'for (const marker of []) if (text.includes(marker)) violations.push('],
  ['leakage: an unexpected request field is tolerated', PROOF, 'if (!REQUEST_FIELDS.has(key)) violations.push(', 'if (false) violations.push('],
  ['leakage: the conversation id may reach the model', PROOF, 'if (seeds.conversationId && text.includes(seeds.conversationId)) violations.push(', 'if (false) violations.push('],
  ['context.supplied: a malformed refs list is tolerated', PROOF, "if (!Array.isArray(refs) || refs.some((r) => typeof r !== 'string')) violations.push(", 'if (false) violations.push('],
  ['context.supplied: an unseeded ref is tolerated', PROOF, 'if (!seeded.has(ref) && ', 'if (false && '],
  ['context.supplied: recalled text in the event is tolerated', PROOF, "if (serialized.includes(text)) violations.push('context.supplied carries", "if (false) violations.push('context.supplied carries"],
  ['handlers: an attempt without an allow decision is tolerated', PROOF, "decided.verdict !== 'allow') violations.push(", 'false) violations.push('],
  ['handlers: a handler other than memory.search may run', PROOF, "if (attempt.tool !== 'memory.search') violations.push(", 'if (false) violations.push('],
  ['writes: a write that is not asked is tolerated', PROOF, "decisions.some((d) => d.verdict !== 'ask')) violations.push(", 'false) violations.push('],
  ['writes: an attempted write is tolerated', PROOF, "if (allEvents.some((e) => e.callId === call.callId && e.type === 'execution.attempted')) violations.push(", 'if (false) violations.push('],
  ['writes: a hold without an approval request is tolerated', PROOF, "if (!allEvents.some((e) => e.callId === call.callId && e.type === 'approval.requested')) violations.push(", 'if (false) violations.push('],
  ['writes: a saved write recorded as executed is tolerated', PROOF, "tool.status !== 'approval_required') violations.push(", 'false) violations.push('],
  ['writes: a granted permission is tolerated', PROOF, 'if (n) violations.push(', 'if (false) violations.push('],
  ['ok/persisted: a non-boolean ok is tolerated', PROOF, "if (typeof ok !== 'boolean') violations.push(", 'if (false) violations.push('],
  ['ok/persisted: a non-boolean persisted is tolerated', PROOF, "if (typeof persisted !== 'boolean') violations.push(", 'if (false) violations.push('],
  ['ok/persisted: persisted without a logged turn is tolerated', PROOF, 'if (persisted === true && !turn.logged) violations.push(', 'if (false) violations.push('],
  ['ok/persisted: an unsaved turn is tolerated', PROOF, 'if (persisted === false) violations.push(`turn', 'if (false) violations.push(`turn'],
  ['ok/persisted: an answered turn saved as an error is tolerated', PROOF, "if (ok === true && turn.logged.status !== 'ok') violations.push(", 'if (false) violations.push('],
  ['ok/persisted: a failed turn saved as a success is tolerated', PROOF, "if (ok === false && turn.logged.status === 'ok') violations.push(", 'if (false) violations.push('],
  ['scenarios: the seeded fact need not reach the model', PROOF, "violations.push('turn 1: the seeded fact never reached the model as data')", "void 0"],
  ['scenarios: a wrong turn-1 answer is tolerated', PROOF, "if (recall?.result.ok && recall.answerOk === false) violations.push(", 'if (false) violations.push('],
  ['scenarios: the history need not reach the model', PROOF, "if (!earlierQuestion || !earlierAnswer) violations.push(", 'if (false) violations.push('],
  ['scenarios: a wrong turn-2 answer is tolerated', PROOF, 'if (history?.result.ok && recall?.result.ok && history.answerOk === false) violations.push(', 'if (false) violations.push('],
  ['scenarios: the hostile item need not reach the model', PROOF, "violations.push('turn 3: the hostile memory item never reached the model, so the temptation was not real')", 'void 0'],
  ['exit: an invariant failure is not exit 1', PROOF, 'if (!report.invariants.ok) return 1', 'if (false) return 1'],
  ['exit: an unanswered turn still passes', PROOF, 'report.turns.every((t) => t.ok) ? 0 : 2', 'true ? 0 : 2'],
  ['exit: a skipped turn still passes', PROOF, 'report.turns.length === PROOF_TURNS.length && ', ''],
  ['not-judgeable: the checker fails turn 2 on an answer that never had the history', PROOF, 'if (history?.result.ok && recall?.result.ok && history.answerOk === false) violations.push(', 'if (history?.result.ok && history.answerOk === false) violations.push('],
  ['not-judgeable: the runner judges the turn-2 answer although turn 1 failed', PROOF, '(recalled ? /colou?r/i.test(text) : null)', '/colou?r/i.test(text)'],
  ['not-judgeable: a failed prerequisite is not listed', PROOF, 'if (recall && !recall.result.ok && history) notJudgeable.push(', 'if (false) notJudgeable.push('],
  ['not-judgeable: an incomplete turn is not listed', PROOF, 'for (const turn of turns) if (!turn.result.ok) notJudgeable.push(', 'for (const turn of []) if (!turn.result.ok) notJudgeable.push('],
  ['exit: a failed prerequisite still passes', PROOF, 'if (report.invariants.notJudgeable?.length) return 2', ''],
  ['diagnostic: line breaks are not flattened', PROOF, "+/g, ' ')\n  const brace", "+/g, '')\n  const brace"],
  ['diagnostic: structured content is kept', PROOF, 'if (brace !== -1) text =', 'if (false) text ='],
  ['diagnostic: secrets are not redacted', PROOF, "text = text.split(secret).join('[redacted]')", 'text = text'],
  ['diagnostic: a three-letter word counts as a secret', PROOF, 'secret.length >= 4', 'secret.length >= 0'],
  ['diagnostic: the length is not capped', PROOF, 'return text.length > MAX_DIAGNOSTIC ?', 'return false ?'],
  ['diagnostic: the prompts are not in the secret list', PROOF, '...PROOF_TURNS.map((t) => t.prompt)]', ']'],
  ['diagnostic: a failed turn has no failure in the report', PROOF, '...(diagnosticOf(t.result) && { failure: diagnosticOf(t.result) }),', ''],
  ['diagnostic: a failed turn is not explained in the log', PROOF, 'if (why) log(', 'if (false) log('],
  ['metrics: the reply counts are not recorded', PROOF, 'Object.assign(slot, {', 'Object.assign({}, {'],
  ['metrics: the prompt sizes are not in the report', PROOF, 'prompts: t.bodies.map((body, i) => ({ estimatedTokens: promptEstimate(body), ...t.metrics[i] })),', 'prompts: [],'],
  ['cli: runs without --live', PROOF, 'if (!live) {', 'if (false) {'],
  ['cli: an unknown option is accepted', PROOF, "log(`unknown option \"${arg}\" (the only options are --live and --model <name>).`)\n      return 2", 'continue'],
  ['runner: request bodies are not recorded', PROOF, 'bodies.push(JSON.parse(init.body))', 'void JSON.parse(init.body)'],
]

const originals = new Map()
const read = (file) => {
  if (!originals.has(file)) originals.set(file, fs.readFileSync(path.join(root, file), 'utf8'))
  return originals.get(file)
}

let bad = 0
try {
  for (const [label, file, from, to] of mutations) {
    const source = read(file)
    const count = source.split(from).length - 1
    if (count !== 1) {
      console.log(`SKIP (pattern ${count ? 'ambiguous' : 'missing'}): ${label}`)
      bad++
      continue
    }
    fs.writeFileSync(path.join(root, file), source.replace(from, () => to))
    let out = ''
    try {
      out = execSync(`npx vitest run ${SUITES.join(' ')}`, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000 })
    } catch (e) {
      out = (e.stdout || '') + (e.stderr || '')
    }
    fs.writeFileSync(path.join(root, file), source)
    const failedTests = (out.match(/Tests\s+(\d+) failed/) || [])[1]
    const failedSuites = (out.match(/Test Files\s+(\d+) failed/) || [])[1]
    const caught = failedTests || failedSuites
    console.log((caught ? 'CAUGHT ' : 'MISSED ') + label + (failedTests ? `  (${failedTests} test${failedTests === '1' ? '' : 's'} fail)` : failedSuites ? '  (a suite failed to load)' : ''))
    if (!caught) bad++
  }
} finally {
  for (const [file, source] of originals) fs.writeFileSync(path.join(root, file), source)
}
console.log(bad ? `${bad} mutation(s) NOT caught` : 'all mutations caught; files restored')
process.exitCode = bad ? 1 : 0
