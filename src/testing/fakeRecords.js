// Test support for anything built on `platform.records` (src/platform/records.js): wraps a real line store and fails on demand, so a test can
// prove what happens when the disk refuses ("journal first", "a compaction is all or nothing"). Nothing here is production code.
//
//   const lines = flakyRecords(createMemoryRecords())
//   lines.failing.append = true      // every append now throws, like a full or unplugged disk
//   lines.failing.append = false
// `calls` counts what reached the wrapper, so a test can also prove that something was NOT attempted.

export function flakyRecords(base) {
  const failing = { append: false, rewrite: false, readAll: false }
  const calls = { append: 0, rewrite: 0, readAll: 0, remove: 0 }
  const boom = (what) => Object.assign(new Error(`simulated ${what} failure`), { name: 'RecordsError', code: 'io_error' })
  return {
    ...base,
    failing,
    calls,
    async append(name, line) {
      calls.append++
      if (failing.append) throw boom('append')
      return base.append(name, line)
    },
    async rewrite(name, lines) {
      calls.rewrite++
      if (failing.rewrite) throw boom('rewrite')
      return base.rewrite(name, lines)
    },
    async readAll(name) {
      calls.readAll++
      if (failing.readAll) throw boom('read')
      return base.readAll(name)
    },
    async remove(name) {
      calls.remove++
      return base.remove(name)
    },
  }
}
