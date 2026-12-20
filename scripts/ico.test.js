import { describe, expect, it } from 'vitest'
import { buildIco } from './ico.mjs'

const png = (n) => Buffer.from(`PNG${'x'.repeat(n)}`)

describe('buildIco', () => {
  it('writes a valid icon header, directory and image data', () => {
    const images = [{ size: 16, png: png(10) }, { size: 256, png: png(30) }]
    const ico = buildIco(images)
    expect(ico.readUInt16LE(0)).toBe(0) // reserved
    expect(ico.readUInt16LE(2)).toBe(1) // icon
    expect(ico.readUInt16LE(4)).toBe(2) // count

    const entry = (i) => ({ w: ico.readUInt8(6 + 16 * i), h: ico.readUInt8(7 + 16 * i), bpp: ico.readUInt16LE(12 + 16 * i), len: ico.readUInt32LE(14 + 16 * i), at: ico.readUInt32LE(18 + 16 * i) })
    expect(entry(0)).toMatchObject({ w: 16, h: 16, bpp: 32, len: images[0].png.length, at: 6 + 32 })
    expect(entry(1)).toMatchObject({ w: 0, h: 0, len: images[1].png.length }) // 0 = 256
    expect(entry(1).at).toBe(entry(0).at + entry(0).len)
    for (const [i, img] of images.entries()) expect(ico.subarray(entry(i).at, entry(i).at + entry(i).len).equals(img.png)).toBe(true)
    expect(ico.length).toBe(6 + 32 + images[0].png.length + images[1].png.length)
  })

  it('refuses nothing to write and sizes Windows cannot store', () => {
    expect(() => buildIco([])).toThrow()
    expect(() => buildIco([{ size: 512, png: png(1) }])).toThrow(/1-256/)
  })
})
