// How fast is Ollama generating RIGHT NOW? Use it before and after any latency benchmark: if it is far below the idle number, something
// else (a game, an animated wallpaper, a video, another GPU app) is using the GPU and the benchmark is meaningless.
//   node HANDOFF/tools/decode-probe.mjs                      3 runs, default model (gpt-oss:20b), think low
//   node HANDOFF/tools/decode-probe.mjs 5 llama3:latest      5 runs, another model (no `think` is sent to non-reasoning models)
// Idle reference on the development PC (an 8 GB consumer GPU, gpt-oss:20b at 57% CPU / 43% GPU): ~31 tok/s. Contended: 4-12 tok/s (measured
// while a game / an animated wallpaper used the GPU; three evaluation runs were ruined that way). Loads the model if it is not loaded (~15 s).
const runs = Number(process.argv[2] ?? 3)
const model = process.argv[3] ?? 'gpt-oss:20b'
const body = {
  model,
  stream: false,
  keep_alive: '30m',
  ...(/^gpt-oss/i.test(model) && { think: 'low' }),
  messages: [{ role: 'user', content: 'Write one paragraph (about 120 words) explaining what diversification means in investing.' }],
  options: { temperature: 0, num_ctx: 8192, num_predict: 400, seed: 7 }, // the same num_ctx as the app: another value makes Ollama reload the model
}
for (let i = 1; i <= runs; i++) {
  const j = await (await fetch('http://127.0.0.1:11434/api/chat', { method: 'POST', body: JSON.stringify(body) })).json()
  if (j.error) throw new Error(j.error)
  console.log(`run ${i}: ${(j.eval_count / (j.eval_duration / 1e9)).toFixed(1)} tok/s generating ${j.eval_count} tokens (model load ${Math.round(j.load_duration / 1e6)} ms)`)
}
