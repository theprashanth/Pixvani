/**
 * Full-size previews of RAW files: every RAW format Pixvani reads (CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2) carries one or
 * more JPEG previews made by the camera. The largest is served for the viewer and zoom, so a RAW-only shoot can be checked
 * at full size without decoding the RAW. The file is only read.
 *
 * The embedded JPEG is stored as the sensor sees it; the RAW's EXIF orientation (images.orientation) is written into the
 * served copy as an Exif block so the browser shows it upright, like the original.
 */
import { open } from 'node:fs/promises'

export interface JpegSpan { start: number; end: number; width: number; height: number }

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf])

/** Parses one JPEG starting at `start` (FF D8): its end (after FF D9) and size, or null when it is not a whole JPEG. */
export function parseJpeg(buf: Uint8Array, start: number): JpegSpan | null {
  const n = buf.length
  if (start + 4 > n || buf[start] !== 0xff || buf[start + 1] !== 0xd8) return null
  let pos = start + 2, width = 0, height = 0
  const u16 = (i: number) => (buf[i] << 8) | buf[i + 1]
  while (pos + 2 <= n) {
    if (buf[pos] !== 0xff) return null
    let m = buf[pos + 1]
    while (m === 0xff && pos + 2 < n) { pos++; m = buf[pos + 1] } // fill bytes
    if (m === 0xd9) return width && height ? { start, end: pos + 2, width, height } : null
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) { pos += 2; continue }
    if (pos + 4 > n) return null
    const len = u16(pos + 2)
    if (len < 2 || pos + 2 + len > n) return null
    if (SOF.has(m) && len >= 7) { height = u16(pos + 5); width = u16(pos + 7) }
    pos += 2 + len
    if (m === 0xda) {
      // Entropy-coded data: runs to the next marker that is not a stuffed 00 or a restart marker.
      while (pos + 1 < n && !(buf[pos] === 0xff && buf[pos + 1] !== 0x00 && !(buf[pos + 1] >= 0xd0 && buf[pos + 1] <= 0xd7))) pos++
    }
  }
  return null
}

/** The largest whole JPEG inside a file (by pixel count), or null. JPEGs nested inside a found one (its thumbnail) are skipped. */
export function largestEmbeddedJpeg(buf: Uint8Array): JpegSpan | null {
  let best: JpegSpan | null = null
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)
  const sig = Buffer.from([0xff, 0xd8, 0xff])
  let i = b.indexOf(sig)
  while (i >= 0) {
    const j = parseJpeg(buf, i)
    if (j && (!best || j.width * j.height > best.width * best.height)) best = j
    i = b.indexOf(sig, j ? j.end : i + 2)
  }
  return best
}

/** Removes Exif APP1 blocks of a JPEG and puts one holding only `orientation` (1–8) after SOI. */
export function withOrientation(jpeg: Uint8Array, orientation: number): Buffer {
  const parts: Buffer[] = [Buffer.from([0xff, 0xd8])]
  // Exif: "Exif\0\0" + big-endian TIFF header + one IFD with one entry (0x0112 Orientation, SHORT, 1).
  const tiff = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, 0x00, 0x01, 0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation & 0xff, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff])
  const len = Buffer.alloc(2); len.writeUInt16BE(body.length + 2)
  parts.push(Buffer.from([0xff, 0xe1]), len, body)
  let pos = 2
  const src = Buffer.from(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength)
  while (pos + 4 <= src.length && src[pos] === 0xff) {
    const m = src[pos + 1]
    if (m === 0xda || m === 0xd9) break
    const l = src.readUInt16BE(pos + 2)
    const isExif = m === 0xe1 && src.subarray(pos + 4, pos + 10).toString('latin1') === 'Exif\0\0'
    if (!isExif) parts.push(src.subarray(pos, pos + 2 + l))
    pos += 2 + l
  }
  parts.push(src.subarray(pos))
  return Buffer.concat(parts)
}

/** A few recent previews in memory: moving back and forth between shots does not read the RAW again. */
const cache = new Map<string, Buffer>()
const CACHE_N = 8
/** Previews smaller than this (long side) are the camera's thumbnail only, no better than Pixvani's own. */
export const MIN_PREVIEW_SIDE = 1000

/** The full-size preview of a RAW file, upright, as JPEG bytes; null when it holds no usable JPEG. */
export async function rawPreview(file: string, orientation: number | null): Promise<Buffer | null> {
  const key = `${file}|${orientation ?? 1}`
  const hit = cache.get(key)
  if (hit) { cache.delete(key); cache.set(key, hit); return hit }
  const fh = await open(file, 'r')
  let buf: Buffer
  try { buf = await fh.readFile() } finally { await fh.close() }
  const j = largestEmbeddedJpeg(buf)
  if (!j || Math.max(j.width, j.height) < MIN_PREVIEW_SIDE) return null
  const out = withOrientation(buf.subarray(j.start, j.end), orientation && orientation >= 1 && orientation <= 8 ? orientation : 1)
  cache.set(key, out)
  for (const k of cache.keys()) { if (cache.size <= CACHE_N) break; cache.delete(k) }
  return out
}
