# J.A.R.V.I.S.

> **J.A.R.V.I.S. is a local-first AI portfolio assistant** - an Electron desktop app with a local LLM through [Ollama](https://ollama.com),
> live prices, and CSV import from any broker. **It is unfinished and in active development.** Anyone can use it with their own broker
> exports: nothing about any particular person, bank or account is built in, and your data stays on your machine.

Joint Automated Real-time Valuation & Investment System - a local React + Tailwind v4 dashboard that tracks all your
accounts in one place (banks, brokers, crypto wallets), in **your** currency, with live prices, a net-worth history,
market status, movers, news and events.

**It is a template: nothing about you is built in.** On first launch a three-step setup wizard asks for your currency and
number format, your accounts (any names, any number up to 12) and the stock markets you follow. See "Setup & your profile" below.

**Windows: double-click `start.bat`.** It installs dependencies on first run and opens JARVIS as its own desktop app (own window, no address bar or tabs, no console). `start-web.bat` is the old browser version. For daily use run `npm run desktop:shortcut` once: it puts a J.A.R.V.I.S. shortcut with the app icon on your Desktop (see "App icon and shortcut" below).

For development or the browser version (`start-web.bat` opens it in your browser; close its window to stop it):

```bash
npm install
npm run dev      # http://localhost:5173  (quotes/news/calendars go through the dev proxy)
npm test         # vitest - includes an architecture guard
npm run import:check   # dry-run of the CSV import for data/*.csv (see below)
```

**As a desktop app (Electron):** double-click `start.bat` (or the shortcut), or `npm run desktop`. See "Desktop app" below.

## Desktop app (Electron)
Why Electron: the React app talks to the outside world only through `src/platform/`, and the desktop adapter (`src/platform/electron.js`) needs a *Node* main process - which is also where the CSV import
pipeline already lives. Tauri would need a Rust toolchain (rustup + MSVC C++ build tools); Electron needs nothing beyond `npm`. Tauri or Capacitor (mobile) can be added later as another adapter with the same shape.

```bash
npm run desktop:dev        # hot-reload: starts Vite and opens the app window on it (F12 = dev tools)
npm run desktop            # builds the web app, then opens it as a desktop app
npm run desktop:selftest   # opens it hidden, runs 11 checks from inside the app, prints PASS/FAIL (exit code 0/1)
npm run desktop:pack       # unpacked app: release/win-unpacked/J.A.R.V.I.S.exe
npm run desktop:dist       # portable single-file .exe + .zip in release/
npm run desktop:installer  # NSIS installer (see the note on Smart App Control below)
npm run desktop:icons      # build/icon.png + build/icon.ico from build/custom-icon.png (yours) or build/icon.svg (built-in)
npm run desktop:shortcut   # a J.A.R.V.I.S. shortcut with the icon on your Desktop (add -- --start-menu for the Start menu too)
npm run desktop:launch     # start the desktop app detached with no console (what the shortcut runs)
```

| Piece | File |
| --- | --- |
| Window (frameless, dark title bar, remembers size/position), protocol, IPC, self-test | `electron/main.mjs` |
| The only door between the page and the system (`window.jarvisNative`) | `electron/preload.cjs` |
| Which requests the page may make (allow-list built from `platform/routes.js`) | `electron/httpPolicy.mjs` |
| Persistent store (atomic JSON file, API key encrypted by the OS) | `electron/store.mjs` |
| Renderer-side adapter, same shape as the browser one | `src/platform/electron.js` |
| Custom title bar | `src/app/components/TitleBar.jsx` |
| Packaging config | `electron-builder.yml` |

## App icon and shortcut
The app is a real desktop window: frameless with its own dark title bar, no address bar, no tabs, one instance at a time, and its own taskbar identity (`com.jarvis.dashboard`).
- **Your own icon:** save a square PNG (256 px or larger, 512+ is better, transparent background looks best) as `build/custom-icon.png`, then run `npm run desktop:icons` (it writes `build/icon.png` and a multi-size `build/icon.ico`) and `npm run desktop:shortcut`. Delete `custom-icon.png` to go back to the built-in icon. The window and taskbar pick the new icon up on the next start; a packaged exe (`desktop:dist`) bakes it in.
- **Shortcut:** `npm run desktop:shortcut` makes `J.A.R.V.I.S.lnk` on the Desktop (Start menu with `-- --start-menu`, from where you can pin it to the taskbar). It runs `scripts/launch-desktop.vbs`, which starts the app with no console window and rebuilds first only if `src/` changed. If it cannot start, it says why (`launch-error.log` for a failed build).
- **Why the shortcut and not a packaged .exe:** a packaged, renamed `J.A.R.V.I.S.exe` (what Discord ships) needs the exe to be code-signed on a PC with Smart App Control (see below). The shortcut runs Electron's own signed runtime, so it works everywhere; the process is called `electron.exe` in Task Manager.
- **Your data:** the desktop app keeps its own store (`%APPDATA%\jarvis\jarvis-store.json` when started from source, `%APPDATA%\J.A.R.V.I.S.\` when packaged), separate from the browser version. Move data with Settings > Data > EXPORT / IMPORT.

What changes on the desktop:
- **Storage** is a file in the app's data folder (`%APPDATA%\J.A.R.V.I.S.\jarvis-store.json` on Windows), not the browser's localStorage. It survives changes of the app's address, is written atomically, and the Finnhub key is encrypted with the OS credential store.
  To move data from the browser build: Settings > Data > EXPORT there, IMPORT here.
- **Market data** is fetched by the main process: no CORS and no dev-server proxy. Only the services in `routes.js` are reachable (https, GET, a short header allow-list); anything else is refused.
- **Files**: native open/save dialogs. **Data folder import**: drop broker exports into `Documents\JARVIS\data` (Settings > Data > OPEN DATA FOLDER) - the same import endpoint as the dev server, served by the app.
- **Security**: sandboxed page with no Node.js, context isolation, a strict Content-Security-Policy, no permissions granted, links open in your browser, the window can never navigate away from the app. The JetBrains Mono font is bundled - no network fonts.
- **Keys**: F11 full screen, Ctrl +/- /0 zoom.

**Windows and Smart App Control.** Unsigned executables are blocked when Smart App Control is enforced (Settings > Privacy & security > Windows Security > App & browser control). On such a machine: `npm run desktop` and `desktop:dev` use Electron's own signed runtime and work; the NSIS installer cannot even be *built*
(its builder must run an unsigned helper exe), and a packaged exe may be blocked in part. Fixes: sign the build (a certificate from a trusted CA, or Microsoft Trusted Signing - a self-signed certificate does not satisfy Smart App Control; see `scripts/no-sign.cjs`), build the installer on a machine or CI runner without it,
or use `npm run desktop`. Turning Smart App Control off is a one-way switch in Windows - only do that if you understand the trade-off. If Electron reports it "failed to install correctly", run `node node_modules/electron/install.js`.

## Setup & your profile (template mode)
First run shows the **setup wizard** (also reachable later: Settings > Data > *Start over*):

1. **Region** - base currency (any of the 31 ECB currencies: USD, EUR, GBP, DKK, JPY, ...) and number/date format. Everything is valued and totalled in the base currency
   (FX via Frankfurter/ECB, with a flagged approximate fallback when offline). Picking a currency suggests its usual format.
2. **Accounts** - one entry per bank / broker / wallet: name, type (bank, brokerage, retirement, crypto, other) and colour. Start from a template or build your own.
3. **Markets** - which exchanges appear in Market status (suggested for your currency) plus a starter watchlist (US large caps + a few local names).

Then type balances / positions per account (EDIT) or import a broker CSV. Everything is stored in this browser; nothing is sent anywhere.
Change any of it later in **Settings**: *Accounts* (currency & format, rename / add / remove accounts, target allocation), *Markets* (exchanges, watchlist, data sources, news).

Where it lives in code - to change a default, edit one small file, no hunting:

| What | File |
| --- | --- |
| Currency list, offline FX approximations, suggested formats/locales | `src/core/config/currencies.js` |
| Account types, colours, setup templates, per-currency exchange + watchlist suggestions | `src/core/config/profile.js` |
| Asset classes and their labels/colours | `src/core/config/portfolios.js` |
| Exchanges and their hours | `src/core/lib/markets.js` |
| Default watchlist, refresh options, default settings | `src/core/config/settings.js` |
| Sector baskets for Top movers | `src/core/config/sectors.js` |
| Profile state, migrations, validation | `src/core/store/` (`portfolioReducer.js`, `sanitize.js`) |

Existing installs are migrated automatically: data saved before profiles existed is loaded as-is with the currency and format it always had (DKK / da-DK), so nothing is lost.

## Architecture (built to be packaged as a desktop app)

```
src/
  platform/   ports + adapters: the ONLY place that touches storage, files, downloads, links and service URLs
    browser.js  (today)   tauri.js / electron.js (later)   routes.js   README.md
  core/       UI-free, DOM-free logic - runs in Node, a desktop main process and tests
    config/  lib/  store/  services/ (prices, finnhub, news, events, backcast)  import/  terminal/
  app/        React UI: main.jsx, App.jsx, zones/, components/, hooks/, context/, layout/
server/       dev-only Node glue (data/ folder import, Vite plugin)      scripts/  CLI tools
```

| Layer | May use | May not use |
| --- | --- | --- |
| `platform/` | anything (it is the adapter) | `app/` |
| `core/` | `platform/` | React, `window`/`document`/`navigator`, `localStorage`, hard-coded `/api/...`, `app/` |
| `app/` | DOM for rendering, `core/`, `platform/` | `localStorage`, hard-coded proxy URLs |

`src/platform/architecture.test.js` enforces this, and the Vite dev proxy is generated from `platform/routes.js` - the same table
the services build their URLs from. **Moving to Tauri/Electron** means writing one adapter with the same shape as `browser.js`
(storage, `http.url/fetch`, `files.pickFiles/readFile/saveFile`, `openExternal`); see `src/platform/README.md`.

## Layout (zones follow the wireframe)

```
| 1  Top bar: clock, JARVIS status, mail, refresh, Settings + alert ticker |
| 2 Net worth        | 3 AI core (HUD)   | 4 Market status                |
| 6 Portfolios /     | 5 Portfolio graph | 7 World news                   |
|   Terminal / Notes |-------------------|--------------------------------|
| 11 Commodities     | 8 Top movers      | 9 Movers · portfolios | 10 Events |
```
Placement lives in `src/app/layout/areas.js` (12-col x 4-row grid on lg+; zones stack in order on tablet/phone).

| Zone | What it shows | Source |
| --- | --- | --- |
| 1 | Clock, ONLINE / DEGRADED / OFFLINE, mail indicator, and the **macro & market-crash alert ticker** (flashes red on critical alerts) | local + feed results, see "Alerts" |
| 3 | **AI core**: a rotating 3D sphere of glowing network lines with data pulses (Canvas 2D; spin, pulses, scan band and colour follow real activity: syncing, analyzing, alert, offline; static when animations are off; paused while off-screen). Beside it a **live-data health** readout: LIVE / PARTIAL / STALE / CONNECTING / NO DATA / OFFLINE plus network / prices / movers check-dots (hover for details: quotes received, age, providers, last trade) | real feed results, see "Live-data health" |
| 2 | Net worth, day change (live-priced positions only), asset-class split | your data |
| 4 | Every exchange (and crypto) open/closed + countdown, all visible at once - no scrolling | computed |
| 5 | **Central panel, three views** (Chart / Table / Breakdown switcher in its header, or from the terminal). **Chart**: net-worth curve 1D/1W/1M/1Y/ALL, recorded history + dashed ESTIMATED past. **Table**: every position and balance across all accounts, sortable by asset / account / class / value / day / P&L, filter by account and asset class. **Breakdown**: stacked bar + ranked list grouped by asset class, account or holding | see "History" and "Central panel" |
| 11 | **Commodities**: live futures (oil, gas, gold, silver, copper, platinum, grains, coffee...) with price, day change and a 5-day sparkline; you choose which | Yahoo futures (`CL=F`, `GC=F`...) |
| 6 | Compact portfolio rows (value, share, day change) that expand to holdings + P&L + EDIT; IMPORT, terminal, notes | your data |
| 7 | Headlines | public RSS via proxy |
| 8 | Top movers per sector (sectors rotate and the list scrolls continuously; hover pauses): chips, semis, software, healthcare, minerals, consumer, energy, defense, finance, clean tech, real estate, autos, media, AI/data centers, crypto-related, transport, Denmark + your watchlist | Yahoo (only the visible sector is fetched) |
| 9 | Portfolios ranked by today's change on live-priced positions (snapshots are n/a) | your data |
| 10 | Earnings and ex-dividend/payout dates for **only** the tickers you hold or watch, grouped by day | Nasdaq calendars |

## Live-data health
The AI core panel answers "is JARVIS connected and actually receiving fresh prices?" from what the feeds returned (`src/core/lib/dataHealth.js`, pure and tested):
network (`navigator.onLine`), **prices** (your positions: quotes received / expected, age of the last poll) and **movers** (the Yahoo watchlist feed).
LIVE = all fresh; PARTIAL = some quotes or one feed failing; STALE = data older than 3 refresh intervals (min 3 min) or a refresh failing; NO DATA = every feed failing;
CONNECTING = nothing yet. Detail line shows age, providers (Finnhub / Yahoo / CoinGecko) and "MARKETS CLOSED" when no exchange is in regular hours (prices are then the last close, not a live tape).
Yahoo quotes can be delayed by the exchange (up to ~15 min for some); the last-trade age is shown so you can see it. The top-bar ONLINE / DEGRADED pill is derived from the same result.

## History: recorded + estimated
Balances are typed/imported, so no API knows past values. JARVIS **records** your total every 5 minutes while open and on edits.
For the time before that it can show an **ESTIMATED** past (Settings > Estimated history): today's allocation is assumed held throughout and each
class moves with a *real* market series (stocks ~ Nasdaq-100, ETFs ~ MSCI World, crypto ~ Bitcoin, cash flat; daily/hourly/5-minute data),
scaled so it meets the recorded value exactly. Shown dashed and labelled; it ignores deposits, trades and currency moves, is rebuilt automatically
when your allocation changes by more than 10 points, and falls back to a labelled **SIMULATED** random walk only if no market data is reachable.
A jump of >35% between two records (an import) starts the chart from there. Nothing recorded is ever changed.

## Importing portfolios
**Import wizard** (Zone 6 > IMPORT, Settings, or the terminal command `import`): drop or browse CSV/TXT exports, or paste data.
Each file is decoded (UTF-8/UTF-16/Windows-1252), recognised (Nordnet / Saxo / Danske layouts, generic tables, or a free-text note), pre-assigned to one of
*your* accounts when the file or account name makes it obvious (else you choose), cleaned, checked (tickers are verified against Yahoo, otherwise the file value is kept as a dated snapshot) and
shown for review. Nothing is saved until you confirm; importing replaces that portfolio's positions.

**Privacy model** (`src/core/lib/portfolioCsv.js`): an *allow-list* - only name/ticker, quantity, cost, value/price, currency, type and exchange
columns are read; everything else is dropped, personal-looking headers (account no., holder, CPR, IBAN, e-mail, address...) are blocked, kept text
is scrubbed for CPR/IBAN/e-mail/account patterns, filenames are scrubbed on screen, and reports show header names and line numbers only. Raw bytes live in
memory while the wizard is open and are discarded on close. Handled: `;`/`,`/tab files, Danish/English numbers, value in your base currency for foreign rows, cost from a
gain column, London pence, `null` placeholders, one-line notes ("Jeg har 8250,40 kr i bitcoin").

Advanced/dev: drop any `.csv` / `.tsv` / `.txt` in `data/` (name them anything), pick the account for each file, and use
Settings > *Import from data/ folder*, or dry-run from the CLI: `npm run import:check`, `node scripts/import-portfolio.mjs --file <path> --portfolio saxo`.
The wizard, the folder import and the CLI share one pipeline (`src/core/import/`). `data/` is git-ignored.

## Instrument identification: tickers, evidence and "unresolved"
Live pricing runs over **all positions in all accounts** (`usePriceFeed`). Which market-data listing a position IS decided when it is imported, and re-checked for saved positions. The rule is: **a ticker is only used when the listing can be shown to be the instrument the file describes - otherwise the position is marked UNRESOLVED. JARVIS never substitutes a similar instrument.**
- **Evidence** (`src/core/lib/instrument.js`, `core/services/prices/resolve.js`). Candidates come from the file's own symbol, a small dictionary of plain company names (never funds; two-class companies only with their class), and Yahoo's search (several phrasings: the exact file name often finds nothing). Each candidate is checked against Yahoo's own description of it: the **share class** (Mærsk A is not Mærsk B, "A5" is not "B5"), **Acc / UCITS** (an "Acc" fund is not the US-domiciled fund of the same name - IVV is not the UCITS ETF SXR8.DE / CSPX.L), the words of the name, that it is a stock / ETF / fund, and the **currency it trades in** (a file that says EUR gets the EUR line). Several rival home listings that cannot be told apart (GOOG / GOOGL for "Alphabet C") are refused, not guessed.
- **UNRESOLVED.** What cannot be identified keeps the value from the file (a labelled snapshot) and shows an **UNRESOLVED** mark with the reason on hover, in the Portfolios panel and the Holdings table. A market-data position whose ticker contradicts the file is **not priced** (it counts as unpriced) rather than priced with the wrong instrument.
- **Import** (wizard, data folder, CLI): tickers in the file are checked; names with no ticker (Danske Bank's export has none) or a ticker Yahoo does not know are identified as above. The preview says how many were matched and notes a listing in another currency than the file's. The asset class comes from the file's type column, a fund / ETF name, or what Yahoo says the instrument is - **the account type (e.g. "crypto") is only a last-resort default**.
- **Repair of saved positions** (once per session, after the first price fetch): positions with "no price", positions priced with a ticker that contradicts the file's description (only share class and Acc / UCITS count - a renamed company is never "corrected"), and file snapshots are re-identified. Hand-priced positions are never touched. Quantity, cost and name are kept.
- To add a company to the dictionary: one line in `NAME_TO_TICKER` (`tickers.js`). It is only a candidate; the checks above still apply.

## Finnhub (optional live quotes for US holdings)
Settings > *Finnhub API key* (masked; TEST/SAVE/REMOVE). Used for US-listed stocks/ETFs; everything else and any failure falls back to Yahoo/CoinGecko.
Capped at 50 calls/min (sliding window, never waits), 15 s cache, polling pauses while the tab is hidden, 429 -> cooldown, 401 -> stop until the key changes.
The token goes in the `X-Finnhub-Token` header through the proxy, never in a URL. Stored in the platform store (browser: plain localStorage; not in exports).

## Settings, terminal
Settings has four tabs: **General** (clock, animations, refresh interval, estimated history, voice input), **Accounts** (currency & format, accounts, target allocation),
**Markets** (exchanges, watchlist, Finnhub key, news sources) and **Data** (import, backup export/import, reset, start over).
Terminal (local keyword interpreter, English plus some Danish phrasing, **not an LLM**): `networth`, `portfolios`, `today`, `allocation`, `rebalance`, `movers`, `news`, `events`, `markets`, `edit <name>`, `import`, `refresh`, `settings`, `clear`, and the view commands under "Central panel".
A mic button sits next to the terminal input - see "Voice input" below; it fills the input with what you said, and you still press Enter.

## Central panel (views)
Zone 5 shows one view at a time. Switch with the Chart / Table / Breakdown buttons in its header (arrow keys move between them) or ask the terminal - the panel changes at once, no reload:

| Say | Result |
| --- | --- |
| `chart`, `chart 1w`, `show me the graph for the last month` | value chart, optionally at a range (1d 1w 1m 1y all) |
| `table`, `holdings`, `table broker`, `table crypto sorted by day`, `table roth by value ascending`, `table all` | holdings table; an account (any word of its name), an asset class, a sort column and direction; `all` clears the filters. An ambiguous account name is ignored rather than guessed |
| `breakdown`, `breakdown by account`, `details by holding` | where the money is, grouped by asset class / account / holding |

The view, and each view's settings (chart range, table sort and filters, breakdown grouping), are saved with the rest of your data (`jarvis.view.v1`; browser storage, or the data file on desktop) and come back after a reload. A saved account filter for an account you have since deleted is treated as "all". The table's columns adapt to the panel's width (phone: asset, value, day). The table and breakdown always add up to your net worth; unpriced positions count as 0 and are flagged. `allocation` still prints the class split in the terminal.
`src/core/terminal/commands.js` is a pure `runCommand(text, ctx)`; voice input (below) calls exactly this same `submit(transcript)`.

## Voice input (speech-to-text, entirely on this computer)
Click the mic icon next to the terminal input to talk instead of type. Click again to stop; what you said appears in the input box for you to check or edit, exactly like typing - **it is never sent automatically**. Recording also stops on its own after Settings' "max recording length" (30 s by default), so a stuck mic can never listen forever.
- **Runs locally, not in the cloud:** a small Whisper speech model runs inside the app itself (in your browser engine, not a server), so your voice never leaves this computer. The one time it needs the internet is the initial one-off download of the model (~250 MB, from Hugging Face) - after that, voice input works with no internet connection at all.
- **First use:** Settings > General > *Voice input* shows whether the model is installed. On the desktop app, press DOWNLOAD there. If you are running the browser/dev build instead, run `npm run stt:model` once in a terminal in the project folder.
- **Language:** the model understands many languages, including Danish, from the same download. Settings lets you force one (faster, more reliable) or leave it on auto-detect.
- The mic button shows four states: idle (ready), listening (recording - click to stop), processing (transcribing), and an error state (denied microphone access, no microphone found, or the model is not installed) with a one-line explanation and a retry.
- If your browser or Windows blocks the microphone, JARVIS says so plainly instead of failing silently; allow it in your browser's site permissions or Windows' microphone privacy settings, then try again.

## AI brain (local model via Ollama)
Anything the terminal does not treat as a short command goes to **your own Ollama** on `localhost:11434` (nothing leaves your computer). Install Ollama, then `ollama pull gpt-oss:20b`; JARVIS uses the first installed model from the preference list in `src/core/config/ai.js` (gpt-oss:20b, then Llama 3, then whatever it finds). Per-model request quirks (gpt-oss needs `think: low` and extra reply budget) live in the same file.
- **Short phrases and actions stay instant and local** (`networth`, `movers`, `chart 1w`, `table broker sort day`, `edit ...`); a **whole sentence** ("hvor stor en del af min formue ligger i krypto?", "what if crypto falls 30%?", "which ETF did best since I bought it?", "explain my portfolio") goes to the model. It answers in your language (Danish is detected), in one consistent voice: the answer first, facts kept apart from its own judgement ("My read: ..."), and an honest "not in your data" instead of a guess.
- **It does not do the maths.** JARVIS works out shares, profit and loss, concentration, what moved today, drift from your targets, net worth over time, what-if scenarios ("what if crypto falls 30%", "if I add 100000 to ETFs") and rankings itself, and hands the model the verified results. The model only phrases them. Data problems (a position with no price, an imported price, missing cost basis) are known to it and mentioned when they matter.
- **Every figure in an answer is checked** against the data it was given. If one is not there, the model is asked once to correct it, and if it still is not, the terminal adds a warning line ("Could not verify against your data: ...").
- **It keeps four kinds of exposure apart:** asset type (stocks / ETFs / crypto / cash), sector, country or region, and underlying index. Asset type is in your data; **sector and country are not** (positions carry only ticker, name, currency and price), so JARVIS says so plainly and offers only what exists, labelled: the asset-type split, the currency each position trades in (not geography), and the index a fund's own name states. It never estimates a sector or a country. If a position's stored class contradicts how it is priced (for example an Apple share classed as crypto), it tells you the class looks wrong instead of reporting a false crypto share.
- **It never calls a stale or imported price live.** Every value is LIVE (fresh market quote), STALE (last good quote), IMPORTED (from a file or typed, with its date) or NO PRICE, and "are all my prices live?" is answered from that, naming each position that is not. "Is there anything unusual?" reports rule-based flags, each with its rule and threshold (a big move today, concentration, drift from your targets, a large loss, data problems), never a hunch.
- It can also switch the centre panel for you when you ask to see something ("vis mig mine krypto positioner sorteret efter værdi" -> the table filtered to crypto). It only ever runs chart / table / breakdown, and only when your own words ask to see something.
- If Ollama is not running you get a one-line hint (`ollama serve`), and a question the keyword interpreter half-understands still gets its fixed answer.
- Code: `src/core/services/ai/ollama.js` (client and inference settings), `src/core/terminal/{ai,planner,tools,brief,grounding}.js` and `src/core/lib/insights.js` (the pipeline), `useTerminal.js` (routing). Network path: the route `ollama` in `platform/routes.js` (dev: Vite proxy `/api/ollama`; desktop: main process, loopback only, POST allowed only to `/api/chat` and GET `/api/tags`, 3-minute timeout). `node scripts/ai-eval.mjs` runs a fixed set of questions against your Ollama and scores them.
- It is an 8B model: it does not stream (the answer appears when complete, typically 1-3 seconds), and it can still pick the wrong row in a "best/worst" question or phrase something clumsily. The figures are verified against your data, but the model's reading of them is not, so treat the wording as a helpful reading, not a fact.

## Limits
- Yahoo / Nasdaq / RSS / Finnhub go through the dev proxy (`npm run dev` / `vite preview`), not a static host - a desktop adapter calls them directly.
  Yahoo and Nasdaq endpoints are unofficial and may change or rate-limit.
- Events: earnings/dividends for US-listed tickers you hold (Yahoo-priced) or watch; non-US tickers and crypto have no calendar. No macro/market-wide events.
- Day change and P&L: file snapshots have no market price, so only live-priced positions have a day change; cost is converted at the file's own rate (no historical FX).
- Estimated history is a model, not a record (see above).
- FX is daily (ECB) and covers every supported currency in one request (cached 30 min), so a quote in a currency you do not hold - a dual listing - still converts.
  If the service fails the last real rates are kept (flagged stale); only with none cached are approximate rates used, and flagged.

## Commodities
Zone 11 (left column, under the portfolios - which hug their rows, so the column has no dead space). Pick up to 12 in Settings > Markets from crude (WTI, Brent), natural gas, gold, silver, copper, platinum, palladium, wheat, corn, soybeans, coffee, sugar and cocoa.
Prices are USD per unit (per barrel, ounce, pound, bushel...). Yahoo quotes grains, coffee and sugar in US cents; these are scaled to dollars like London pence. The day change comes from Yahoo's reported change
(its previous-close fields just echo the price for futures); the sparkline is 5 days of hourly closes because a 1-day range has no data while a market is closed. The list scrolls by itself only if it does not fit.

## Alerts: macro & market crashes
A ticker inside the top bar (Settings > Alerts to tune or switch off). Two detectors feed it (`src/core/lib/alerts.js`, pure and tested):
- **Headlines** - the news feeds (CNBC, BBC Business + World, MarketWatch, Yahoo Finance, Guardian World, CNBC World) are matched against keyword rules. The policy is deliberately strict:
  - **CRITICAL** is only for world-scale events that *have happened*: an actual invasion, declaration of war or takeover involving the major powers and key regions ("China invades Taiwan", "US invades Iran", "Putin takes over Kyiv", an invasion ordered or imminent), a nuclear weapon used, a global chokepoint (Hormuz, Suez, Panama, Taiwan Strait, Malacca, Bab el-Mandeb) actually closed, an extreme crash (the headline names 5 % or more, 2,000+ Dow points, a "worst day since", circuit breakers), or a systemic financial event (a "Lehman moment", bank runs, a US default).
  - Threats, warnings, fears, drills and talks about those ("threatens to", "warns of", "fears") are capped at **HIGH**. HIGH is everything else that matters to a portfolio: sharp selloffs, energy and supply shocks, military action between major actors, sanctions. Geopolitical rules only fire when a major actor (US, China, Russia, Iran, Israel, Taiwan, Ukraine, NATO, the Koreas, Saudi Arabia, India, Japan ...) is named, so a local incident elsewhere is ignored.
  - **Ignored completely**: retrospectives (arrests, trials, sentencing, anniversaries, "years after"), headlines about an event from a past year ("2021 assassination ..."), questions, explainers, opinion and single-company news. Headlines older than 8 h are history. The World News panel itself still lists every headline; only the alert strip is filtered.
- **Market shocks** - live readings: an index down 2 % (high) or 5 % (critical), VIX above 30 / 45 or jumping 30 % / 80 %, and outsized commodity moves (oil 5 % / 12 %, gold 3 % / 7 %...).
Critical alerts flash the bar and the top panel red until you acknowledge them; click an item for details and the source link, then acknowledge or dismiss (remembered for 24 h). Sensitivity (Settings > Alerts): **critical only (the default)** / high+critical / everything. A sensitivity you saved earlier is kept - switch it to "Critical only" to get the strict behaviour.
It is a keyword filter over public headlines, not a signal service: it can miss an event or misread a headline - always check the source. *Flash a test alert* in Settings shows what a critical alert looks like.

## Mail notifications (placeholder)
The envelope in the top bar and the pop-up notifications are built and can be previewed (Settings > Alerts > *Preview a notification*, marked SAMPLE); the Gmail connection itself is not available yet.
The seam is `src/core/services/mail/`: a provider interface (`connect`, `disconnect`, `fetchUnread`) documented in `providers.js` together with what the real Gmail provider needs (read-only OAuth + PKCE, metadata only, tokens in the platform store),
and a store that turns *new* unread messages into pop-ups (the first sync only sets a baseline). Plugging in a provider means implementing that interface and listing it in `MAIL_PROVIDERS`.

## Data feed behaviour
Every price/quote request has a timeout and one retry for transient failures (network, timeout, HTTP 429/5xx); Yahoo requests run at most 6 at a time.
Sub-unit quotes are scaled to the main unit before valuation: London pence (GBp/GBX), Johannesburg cents (ZAc), Tel Aviv agorot (ILA) - price and previous close alike.
All live feeds share one poll loop (`app/hooks/usePollLoop.js`): it waits the interval after each run finishes (runs never pile up), doubles the wait while a feed keeps failing
(up to 8x), pauses in hidden tabs and catches up when the tab returns. A quote whose currency cannot be converted is reported, not silently left unpriced.

## Net-worth chart
Needs three recorded readings before it draws a line (until then a calm "building history" placeholder counts down to the next reading). While the range is only partly recorded
the unrecorded part is hatched and a RECORDING chip shows how much exists; with very little data the chart zooms to it. Axes use round tick values (right-aligned values, local-time ticks).
