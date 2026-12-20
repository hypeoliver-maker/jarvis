/**
 * Broker exports come in several encodings: Nordnet writes UTF-16 (with BOM), Excel often
 * Windows-1252, others UTF-8. Honour a BOM, sniff BOM-less UTF-16, else strict UTF-8 with a
 * Windows-1252 fallback so æøå survive.
 * @param {Uint8Array|ArrayBuffer} input
 */
export function decodeCsv(input) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2))
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2))
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder('utf-8').decode(b.subarray(3))

  // No BOM: mostly-ASCII UTF-16 has a NUL in every other byte.
  const sample = Math.min(b.length, 400)
  let evenNul = 0
  let oddNul = 0
  for (let i = 0; i < sample; i++) if (b[i] === 0) (i % 2 ? oddNul++ : evenNul++)
  if (sample >= 8 && oddNul / (sample / 2) > 0.3 && evenNul === 0) return new TextDecoder('utf-16le').decode(b)
  if (sample >= 8 && evenNul / (sample / 2) > 0.3 && oddNul === 0) return new TextDecoder('utf-16be').decode(b)

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b)
  } catch {
    return new TextDecoder('windows-1252').decode(b)
  }
}
