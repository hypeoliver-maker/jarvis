// Builds a Windows .ico file from PNG images (one per size). Modern Windows reads PNG-compressed icon entries directly, so no
// bitmap conversion is needed: the file is a small header, a directory, and the PNGs themselves.

/**
 * @param {{ size: number, png: Buffer }[]} images  square PNGs, 1..256 px
 * @returns {Buffer}
 */
export function buildIco(images) {
  if (!images.length) throw new Error('an icon needs at least one image')
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type 1 = icon
  header.writeUInt16LE(images.length, 4)

  let offset = 6 + 16 * images.length
  const directory = images.map(({ size, png }) => {
    if (!Number.isInteger(size) || size < 1 || size > 256) throw new Error(`icon size must be 1-256, got ${size}`)
    const entry = Buffer.alloc(16)
    entry.writeUInt8(size === 256 ? 0 : size, 0) // width  (0 means 256)
    entry.writeUInt8(size === 256 ? 0 : size, 1) // height
    entry.writeUInt16LE(1, 4) // colour planes
    entry.writeUInt16LE(32, 6) // bits per pixel
    entry.writeUInt32LE(png.length, 8)
    entry.writeUInt32LE(offset, 12)
    offset += png.length
    return entry
  })
  return Buffer.concat([header, ...directory, ...images.map((i) => i.png)])
}
