// Grounding: is every figure in the model's answer one that JARVIS actually gave it?
// The model is told to copy numbers from DATA, but an 8B model still invents, "rounds" or silently calculates the odd one. This module reads the
// numbers out of a text (in en-US or da-DK notation) and compares them with the text the model was given. Pure.

const NUMBER = /(?<![\w.,])[-+−]?\d{1,3}(?:[.,  ]\d{3})+(?:[.,]\d+)?|(?<![\w.,])[-+−]?\d+(?:[.,]\d+)?/g

/**
 * What a written number can mean, with how many decimals it shows: "1.234" is 1.234 (3 decimals) or 1234 (thousands),
 * "1.234,5" and "1,234.5" are 1234.5.
 * @returns {{ value: number, decimals: number }[]}
 */
export function readingsOf(token) {
  const t = token.replace(/^[-+−]/, '').replace(/[  ]/g, '') // a (narrow) no-break space is always a group separator
  const seps = t.match(/[.,]/g) ?? []
  if (!seps.length) return [{ value: Number(t), decimals: 0 }]
  const lastAt = Math.max(t.lastIndexOf('.'), t.lastIndexOf(','))
  const after = t.length - lastAt - 1
  if (new Set(seps).size === 2) return [{ value: Number(`${t.slice(0, lastAt).replace(/[.,]/g, '')}.${t.slice(lastAt + 1)}`), decimals: after }]
  if (seps.length > 1) return [{ value: Number(t.replace(/[.,]/g, '')), decimals: 0 }]
  const decimal = { value: Number(t.replace(',', '.')), decimals: after }
  return after === 3 ? [decimal, { value: Number(t.replace(/[.,]/g, '')), decimals: 0 }] : [decimal]
}

export const valuesOf = (token) => readingsOf(token).map((r) => r.value)

/** @returns {{ raw: string, values: number[], readings: {value: number, decimals: number}[], percent: boolean, index: number }[]} every number in `text` (a sign is not part of the value) */
export function numbersIn(text) {
  const s = String(text ?? '')
  return [...s.matchAll(NUMBER)].map((m) => {
    const readings = readingsOf(m[0]).filter((r) => Number.isFinite(r.value))
    return { raw: m[0], values: readings.map((r) => r.value), readings, percent: /^\s?%/.test(s.slice(m.index + m[0].length)), index: m.index }
  })
}

const isTrivial = (n) => !n.percent && n.readings.every((r) => Number.isInteger(r.value) && ((r.value >= 0 && r.value <= 31) || (r.value >= 1990 && r.value <= 2100))) // counts, list numbers, days, years

/**
 * The figures in `answer` that appear nowhere in `sources` (the text the model was given: the data block, tool results, the question).
 * A figure counts as present when it equals one of them to the precision it is written with ("13%" matches 13.1%).
 * Small whole numbers that are not percentages (counts, list numbers, days, years) are not checked.
 * @returns {string[]} the offending numbers, as written, without repeats
 */
export function ungrounded(answer, sources) {
  const known = numbersIn(Array.isArray(sources) ? sources.join('\n') : sources).flatMap((n) => n.values)
  const bad = new Set()
  for (const n of numbersIn(answer)) {
    if (isTrivial(n)) continue
    const ok = n.readings.some((r) => known.some((k) => Math.abs(k - r.value) <= 0.5 * 10 ** -r.decimals + 1e-9))
    if (!ok) bad.add(n.raw)
  }
  return [...bad]
}
