import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { MAX_BYTES } from '../src/core/lib/portfolioCsv.js'
import { decodeCsv } from '../src/core/import/decode.js'
import { runImport } from '../src/core/import/pipeline.js'
import { verifyYahooTickers } from '../src/core/import/verify.js'

// Node-side glue for the dev data/ folder import and the CLI. It only does the file system part
// (find, stat, read); parsing, cleaning and ticker checks are the shared pipeline in src/core/import.
// The CSV is read HERE and only the sanitized result leaves this module.
//
// Any .csv / .tsv / .txt file directly inside <project>/data/ can be imported. Callers name a file by its exact
// name from the listing (never a path), so there is nothing to traverse.

export { decodeCsv, verifyYahooTickers }

const IMPORT_FILE = /^(?!readme)[^/\\]+\.(csv|tsv|txt)$/i

/** The importable files in `dir` (names, sizes and dates only - never contents). */
export async function listImportFiles(dir) {
  let names = []
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const files = await Promise.all(
    names
      .filter((n) => IMPORT_FILE.test(n))
      .map(async (filename) => {
        try {
          const s = await stat(path.join(dir, filename))
          return s.isFile() ? { filename, size: s.size, modifiedAt: s.mtimeMs } : null
        } catch {
          return null
        }
      }),
  )
  return files.filter(Boolean).sort((a, b) => a.filename.localeCompare(b.filename))
}

/**
 * Read + sanitize one file at an explicit path (the CLI accepts "any local path").
 * @param {{id: string, name?: string, kind?: string}} portfolio  destination account
 * @param {object} opts  baseCurrency, mode, verify ... (see runImport)
 */
export async function sanitizeFile(filePath, portfolio, opts = {}) {
  const filename = path.basename(filePath)
  const base = { portfolioId: portfolio.id, portfolioName: portfolio.name ?? portfolio.id, filename }

  let bytes
  try {
    const s = await stat(filePath)
    if (!s.isFile()) return { ...base, ok: false, error: `${filename} is not a file.` }
    if (s.size > MAX_BYTES) return { ...base, ok: false, error: 'The file is larger than 2 MB - is it really a portfolio export?' }
    bytes = await readFile(filePath)
  } catch (e) {
    return { ...base, ok: false, error: e.code === 'ENOENT' ? `File not found: ${filename}` : `Could not read the file (${e.code ?? 'error'}).` }
  }
  return { ...base, ...(await runImport({ bytes, portfolio, ...opts })) }
}

/** A file from the data/ folder, by its exact listed name. */
export async function loadSanitized(dir, filename, portfolio, opts) {
  const listed = (await listImportFiles(dir)).some((f) => f.filename === filename)
  if (!listed) return { portfolioId: portfolio.id, portfolioName: portfolio.name ?? portfolio.id, filename, ok: false, error: `File not found: ${filename}` }
  return sanitizeFile(path.join(dir, filename), portfolio, opts)
}
