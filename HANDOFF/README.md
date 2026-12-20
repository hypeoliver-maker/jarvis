# HANDOFF - read this first (first written 2026-09-21; brought up to date 2026-10-01 after the Phase 3.1-3.6 sessions)

You are continuing work on **J.A.R.V.I.S.**, a portfolio dashboard built with Claude over several sessions.
This folder is everything the previous session knew that is NOT already in `CLAUDE.md` / `README.md` (those two are current and are the
working manual; `CLAUDE.md` is auto-loaded when your working directory is this project).

## Read in this order
| File | What it holds |
| --- | --- |
| `README.md` (this) | the 60-second picture, the rules you must not break |
| `01-state-and-history.md` | what exists, what each work item changed, in what order, and the decisions behind it |
| `02-user-and-workflow.md` | how to work here, tooling traps (this is where hours are saved) |
| `03-open-items.md` | what is unfinished, what was offered but not done, known oddities |
| `04-how-to-verify.md` | recipes for testing the REAL app (not just unit tests), safely |
| `05-jarvis-architecture.md` | the approved directions and nine-phase roadmap, the architecture design and the product decisions - read before touching the AI layer, the kernel, memory, context or `src/assistant/`; its "Phase 1 record" describes the kernel as built, "Phase 2 record" the Ollama provider, and its "Phase 3 record" / "Phase 3.5 record" / "Phase 3.6 record" the memory engine, conversation log, context engine, kernel seam and assistant composition root - by far the biggest section of this file now, read it before changing any of those five directories |
| `tools/` | diagnostic scripts from the last session (see `tools/README.md`) |

## The 60-second picture
- **Where:** your clone of the repo, e.g. `C:\Users\<you>\Desktop\JARVIS` (developed on Windows 11 with PowerShell + Git Bash). If a session starts in another project folder, do not mix them up.
- **What:** React 19 + Tailwind v4 + Vite dashboard, packaged as an Electron desktop app. Local-only. Tracks accounts (banks/brokers/crypto) in the user's own currency with live prices (Yahoo, CoinGecko, Finnhub), net-worth history, market status, movers, news, events, commodities, macro alerts, a terminal that talks to a **local Llama 3 via Ollama**, and voice input into that terminal via a **local Whisper model** (no cloud STT).
- **State right now:** everything the user can see works, unchanged. `npm test` = **2073 tests / 86 files, all pass** (the pre-Phase-3 application + Phase 2 provider suite, unchanged, plus `src/kernel` 293, `src/memory` 397, `src/context` 126, `src/assistant` 23, `scripts/assistant-proof` 70); `npm run desktop:selftest` = 11/11 PASS (last run at Phase 1/3.1; Phase 2 changed no application code; Phase 3.1 added the Electron/platform records layer and its tests; the terminal/UI and AI-provider pathway are unchanged through 3.6); production build OK; `node scripts/ai-eval.mjs` = **28/28** on `gpt-oss:20b` (~8 s per question on an idle machine, not re-run since Phase 3 touches none of this path). Voice input works in the real app (01 section 11) but has never heard real Danish speech - the user has to try it. The terminal AI is still the same `gpt-oss:20b`/`llama3` pipeline as before (01 section 12) - **the live terminal has not changed at all across the whole of Phase 3**; it still runs `core/terminal/ai.js`'s own pathway, not the kernel. **Phase 1 (the kernel, `src/kernel/`) was implemented 2026-09-24, committed `d2e4ba1` (`01` section 13); Phase 2.1/2.2 (an Ollama provider behind the kernel's model port) 2026-09-25, committed `c96676f` (`01` section 14); Phase 2.3 (the live proof against the real gpt-oss) ran 2026-09-25, exit 0 (`01` section 15); Phase 3.1-3.6 (records+journal, memory engine+tools, conversation log, context engine, the kernel's history/context/meta seam, and `src/assistant/` - the production composition root) are ALL DONE, committed as `5e46a8b`, `9780e7f` and `e65f0a4` (2026-09-26 through 2026-10-01; full detail: `05`'s "Phase 3 record" / "Phase 3.5 record" / "Phase 3.6 record", chronological index: `01` section 16). None of Phase 3's work is wired into the app - that is Phase 3.8, not started. 2.4 and 3.7 have also not started; each future phase needs its own explicit go-ahead.** **The user must restart JARVIS (`start.bat`) to run the latest code**; the packaged exe in `release/` is stale.
- **How it is meant to run:** double-click `start.bat` (desktop app, no console, no browser) or the Desktop shortcut `J.A.R.V.I.S.lnk`. **It is a desktop app, not a browser app.**
- **The user's data:** `%APPDATA%\jarvis\jarvis-store.json` (desktop store when started from source). Back it up as `jarvis-store.backup-<what>.json` before any data-changing fix. Treat both as private (see rules).

## Rules that override your habits
1. **Do not guess financial instruments.** A ticker is used only when the listing is *shown* to be the instrument the file describes; otherwise the position is `unresolved` with a reason. Never substitute a "similar" instrument. (`CLAUDE.md` > "Instrument identification".)
2. **Verify in the real app, with real data, then report honestly.** Unit tests were repeatedly green while the real app was wrong (invisible window, frozen Settings, wrong instruments). See `04-how-to-verify.md`.
3. **Personal data:** the user's portfolio is private. Read instrument names/tickers only, never print quantities, costs or values into chat. If you copy their store for a test, copy it into the session scratchpad and **delete it afterwards**. Never take full-screen screenshots (multi-monitor; it exposed unrelated content once).
4. **Never change system security settings** (Windows Smart App Control etc.) - explain and let the user decide. (SAC once blocked `electron.exe` after `npm run desktop:dist`; the fix was reinstalling the electron package, see 02.)
5. **Clean up after yourself:** stop dev servers and Electron instances you started, close the remote-debugging port, delete scratch copies of data.
6. **Be candid about your own mistakes.** The previous session misdiagnosed a "mojibake" bug that was a PowerShell display artifact; it said so and corrected it.
7. **Keep it modular and in the existing architecture** (`platform/` is the only door to storage/network; `core/` is UI-free; enforced by `src/platform/architecture.test.js`). Add regression tests for every bug you fix.
8. **Do not start anything the user has not asked for** (see 03-open-items.md: those are options to offer, not tasks). The AI layer (phase 3) is already built and working.
9. **Latency numbers are only valid on an idle GPU.** A game or an animated wallpaper on the same GPU made whole evaluation runs meaningless (02). Probe decode speed before and after, compare designs back to back, and say plainly when a measurement was contended.

## First five commands
```bash
cd C:\Users\<you>\Desktop\JARVIS
npm test                      # expect 2073 passed (86 files: application + provider suite, unchanged, plus kernel 293 / memory 397 / context 126 / assistant 23, assistant-proof 70)
node scripts/ai-eval.mjs      # AI layer against the real Ollama (gpt-oss:20b): expect 28/28, ~8 s per question - ONLY on an idle GPU (see 02)
node HANDOFF/tools/decode-probe.mjs 2   # ~31 tok/s = idle machine; far lower = something else is using the GPU
npm run desktop:selftest      # expect 11 PASS
curl http://127.0.0.1:11434/api/tags     # is Ollama up (needed for AI tests)
curl http://localhost:5180/api/stt-models  # (with `npm run dev -- --port 5180` running) is the speech model installed - see CLAUDE.md "Voice input"
type CLAUDE.md                # the working manual
```
