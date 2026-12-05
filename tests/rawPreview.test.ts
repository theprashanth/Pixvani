import { describe, expect, it } from 'vitest'
import { largestEmbeddedJpeg, parseJpeg, withOrientation } from '../apps/desktop/electron/services/rawPreview'

/** A structurally valid JPEG: SOI, optional Exif, SOF0 (w × h), SOS with entropy data holding stuffed FF00 and a restart marker, EOI. */
const jpeg = (w: number, h: number, exif = false) => Buffer.from([
  0xff, 0xd8,
  ...(exif ? [0xff, 0xe1, 0x00, 0x0a, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 0x4d, 0x4d] : []),
  0xff, 0xc0, 0x00, 0x0b, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x01, 0x01, 0x11, 0x00,
  0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
  0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0x78, // stuffed FF 00 and a restart marker inside the data
  0xff, 0xd9
])
const junk = (n: number) => Buffer.alloc(n, 0x5a)

describe('RAW embedded previews', () => {
  it('parses a whole JPEG and its size, through stuffed bytes and restart markers', () => {
    const j = jpeg(1616, 1080)
    expect(parseJpeg(j, 0)).toEqual({ start: 0, end: j.length, width: 1616, height: 1080 })
    expect(parseJpeg(j.subarray(0, j.length - 2), 0)).toBeNull() // cut short
  })

  it('finds the largest JPEG in a RAW-like file', () => {
    const small = jpeg(160, 120), big = jpeg(6000, 4000), mid = jpeg(1616, 1080)
    const file = Buffer.concat([junk(50), small, junk(30), big, junk(10), mid, junk(5)])
    const j = largestEmbeddedJpeg(file)!
    expect([j.width, j.height]).toEqual([6000, 4000])
    expect(file.subarray(j.start, j.end).equals(big)).toBe(true)
    expect(largestEmbeddedJpeg(junk(100))).toBeNull()
  })

  it('writes the RAW orientation as the only Exif block and keeps the image data', () => {
    const src = jpeg(1616, 1080, true)
    const out = withOrientation(src, 8)
    expect(out.subarray(0, 4)).toEqual(Buffer.from([0xff, 0xd8, 0xff, 0xe1]))
    expect(out.indexOf(Buffer.from('Exif\0\0', 'latin1'))).toBe(6)
    expect(out.indexOf(Buffer.from('Exif\0\0', 'latin1'), 7)).toBe(-1) // the old Exif block is gone
    expect(out.indexOf(Buffer.from([0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, 0x08]))).toBeGreaterThan(0)
    expect(parseJpeg(out, 0)).toMatchObject({ width: 1616, height: 1080, end: out.length })
  })
})
