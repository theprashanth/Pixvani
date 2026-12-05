/**
 * Step 4: Lightroom metadata for exported copies (pure; no file access).
 *
 * - Proprietary RAW copies get an .xmp sidecar (Lightroom reads sidecars only for those).
 * - JPEG copies can carry the XMP inside the file: Lightroom ignores sidecars for JPEG.
 *   Camera JPEGs often already hold a padded XMP block (Sony: `<xmp:Rating>0</xmp:Rating>` + ~57 KB of spaces).
 *   Pixvani merges into that block and keeps its size when the padding allows, so nothing else in the file moves.
 *   An existing rating other than 0, a colour label or keywords are never overwritten: that photo is skipped.
 * - The originals are never touched; these functions only build bytes for the copies.
 */
import type { ColorLabel, PersonLabel } from '@shared/types'

export interface PhotoMeta {
  /** ★★★★★ in Lightroom. */
  favourite: boolean
  /** Yellow label: Pixvani suggests a look. */
  review: boolean
  /** People recognised in the photo (from Who's who or your own labels). */
  people: PersonLabel[]
  /** Pixvani's shot group, so alternates can be found again. */
  groupId: number | null
  /** The photographer's own stars (1–5; 0 none) and colour label: these win over favourite (5) and review (yellow). */
  rating?: number
  color?: ColorLabel | null
}

const COLOR_NAME: Record<ColorLabel, string> = { red: 'Red', yellow: 'Yellow', green: 'Green', blue: 'Blue', purple: 'Purple' }
/** Lightroom rating and label for a photo: the user's own marks first, then Pixvani's suggestions. */
export function ratingAndLabel(m: PhotoMeta): { rating: number; label: string | null } {
  return {
    rating: m.rating && m.rating > 0 ? m.rating : m.favourite ? 5 : 0,
    label: m.color ? COLOR_NAME[m.color] : m.review ? 'Yellow' : null
  }
}

/** Extensions that get a sidecar. DNG, HEIC, TIFF and PNG keep metadata inside the file, so they get none. */
export const SIDECAR_EXTENSIONS = ['.cr2', '.cr3', '.nef', '.arw', '.raf', '.orf', '.rw2'] as const
export const needsSidecar = (file: string) => (SIDECAR_EXTENSIONS as readonly string[]).includes(ext(file))
export const isJpeg = (file: string) => ['.jpg', '.jpeg'].includes(ext(file))
const ext = (f: string) => { const i = f.lastIndexOf('.'); return i < 0 ? '' : f.slice(i).toLowerCase() }

/** "day1/NLN0001 (2).ARW" → "day1/NLN0001 (2).xmp" (Lightroom's naming: the extension is replaced). */
export function sidecarRel(copyRel: string): string {
  const slash = copyRel.lastIndexOf('/'), dot = copyRel.lastIndexOf('.')
  return `${dot > slash ? copyRel.slice(0, dot) : copyRel}.xmp`
}

const LABEL: Record<PersonLabel, string> = { bride: 'Bride', groom: 'Groom', family: 'Family', friend: 'Friend', relative: 'Relative' }

export function keywords(m: PhotoMeta): { flat: string[]; hierarchical: string[] } {
  const people = [...new Set(m.people)].sort().map((p) => LABEL[p])
  const group = m.groupId != null ? `Group ${m.groupId}` : null
  return {
    flat: ['Pixvani', ...people, ...(group ? [group] : [])],
    hierarchical: ['Pixvani', ...people.map((p) => `Pixvani|People|${p}`), ...(group ? [`Pixvani|Groups|${group}`] : [])]
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!)
const bag = (tag: string, items: string[]) => `   <${tag}>\n    <rdf:Bag>\n${items.map((i) => `     <rdf:li>${esc(i)}</rdf:li>`).join('\n')}\n    </rdf:Bag>\n   </${tag}>`

/** The rdf:Description with Pixvani's properties. */
export function description(m: PhotoMeta): string {
  const k = keywords(m)
  const rl = ratingAndLabel(m)
  return [
    ` <rdf:Description rdf:about=""\n   xmlns:xmp="http://ns.adobe.com/xap/1.0/"\n   xmlns:dc="http://purl.org/dc/elements/1.1/"\n   xmlns:lr="http://ns.adobe.com/lightroom/1.0/">`,
    ...(rl.rating ? [`   <xmp:Rating>${rl.rating}</xmp:Rating>`] : []),
    ...(rl.label ? [`   <xmp:Label>${rl.label}</xmp:Label>`] : []),
    bag('dc:subject', k.flat),
    bag('lr:hierarchicalSubject', k.hierarchical),
    ' </rdf:Description>'
  ].join('\n')
}

const XMPMETA_OPEN = '<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Pixvani">\n <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
const XMPMETA_CLOSE = '\n </rdf:RDF>\n</x:xmpmeta>\n'

/** A standalone sidecar file (the form Lightroom writes: no xpacket wrapper). */
export function sidecarXmp(m: PhotoMeta): string {
  return XMPMETA_OPEN + description(m) + XMPMETA_CLOSE
}

// ---- JPEG ----

export const XMP_NS = Buffer.from('http://ns.adobe.com/xap/1.0/\0', 'latin1')
const MAX_SEG = 0xffff - 2 // segment length field counts itself; payload ≤ 65533 bytes

export type EmbedResult =
  | { ok: true; buf: Buffer; offset: number; newLength: number; oldSegment: Buffer }
  | { ok: false; reason: string }

interface Seg { marker: number; start: number; end: number }

/** The segments before the image data (stops at SOS). Throws if this is not a JPEG. */
function segments(buf: Buffer): Seg[] {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('Not a JPEG file')
  const out: Seg[] = []
  let i = 2
  while (i + 4 <= buf.length) {
    if (buf[i] !== 0xff) throw new Error('Unexpected JPEG structure')
    const marker = buf[i + 1]
    if (marker === 0xff) { i++; continue } // fill byte
    if (marker === 0xda || marker === 0xd9) break
    const len = buf.readUInt16BE(i + 2)
    if (len < 2 || i + 2 + len > buf.length) throw new Error('Damaged JPEG segment')
    out.push({ marker, start: i, end: i + 2 + len })
    i += 2 + len
  }
  return out
}

const isXmpSeg = (buf: Buffer, s: Seg) => s.marker === 0xe1 && buf.subarray(s.start + 4, s.start + 4 + XMP_NS.length).equals(XMP_NS)

function segment(packet: Buffer): Buffer {
  const head = Buffer.alloc(4)
  head[0] = 0xff; head[1] = 0xe1
  head.writeUInt16BE(2 + XMP_NS.length + packet.length, 2)
  return Buffer.concat([head, XMP_NS, packet])
}

/** Wraps an x:xmpmeta in an xpacket, padded with spaces to `total` bytes when possible (in-place editing room). */
function packet(xmpmeta: string, total: number): Buffer {
  const head = '<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>\n', tail = '<?xpacket end="w"?>'
  const bare = Buffer.byteLength(head + xmpmeta + tail)
  // Same size as before when it fits (nothing after it moves); otherwise 2 KB of room.
  const pad = total >= bare ? total - bare : 2048
  // Padding as lines of spaces, as the XMP spec recommends.
  const padding = (' '.repeat(99) + '\n').repeat(Math.floor(pad / 100)) + ' '.repeat(pad % 100)
  return Buffer.from(head + xmpmeta + padding + tail, 'utf8')
}

/** Property local names Pixvani writes; an existing one blocks the merge unless it is a 0 rating. */
const OURS = ['Rating', 'Label', 'subject', 'hierarchicalSubject']

/**
 * Returns the JPEG with Pixvani's XMP, or why it was left as it is.
 * - No XMP yet: a new APP1 segment after the leading APP0/APP1 (JFIF, Exif) segments.
 * - Camera XMP: merged into it; the segment keeps its size when the packet's padding has room.
 * The caller verifies the result: putting `oldSegment` back at `offset` must give the original bytes.
 */
export function embedXmpInJpeg(buf: Buffer, m: PhotoMeta): EmbedResult {
  let segs: Seg[]
  try { segs = segments(buf) } catch (e) { return { ok: false, reason: (e as Error).message } }
  const xmpSegs = segs.filter((s) => isXmpSeg(buf, s))
  if (xmpSegs.length > 1) return { ok: false, reason: 'the photo has extended XMP' }
  const ours = description(m)

  if (!xmpSegs.length) {
    let at = 2
    for (const s of segs) { if (s.marker === 0xe0 || s.marker === 0xe1) at = s.end; else break }
    const seg = segment(packet(XMPMETA_OPEN + ours + XMPMETA_CLOSE, 0))
    return { ok: true, buf: Buffer.concat([buf.subarray(0, at), seg, buf.subarray(at)]), offset: at, newLength: seg.length, oldSegment: Buffer.alloc(0) }
  }

  const s = xmpSegs[0]
  const oldSegment = buf.subarray(s.start, s.end)
  let text = buf.subarray(s.start + 4 + XMP_NS.length, s.end).toString('utf8')
  // A rating of 0 means "no rating"; it is the only existing value Pixvani replaces.
  text = text.replace(/\s*<([\w-]+):Rating>\s*0\s*<\/\1:Rating>/g, '').replace(/\s[\w-]+:Rating=(['"])0\1/g, '')
  for (const p of OURS) if (new RegExp(`[<\\s][\\w-]+:${p}[\\s>=/]`).test(text)) return { ok: false, reason: 'the photo already has a rating, label or keywords' }
  const close = text.lastIndexOf('</rdf:RDF>'), open = text.search(/<x:xmpmeta[\s>]/), end = text.indexOf('</x:xmpmeta>')
  if (close < 0 || open < 0 || end < close) return { ok: false, reason: 'the photo’s XMP could not be read' }
  const xmpmeta = text.slice(open, close) + ours + '\n' + text.slice(close, end + '</x:xmpmeta>'.length) + '\n'
  const oldPayload = s.end - s.start - 4 - XMP_NS.length
  const pk = packet(xmpmeta, oldPayload)
  if (pk.length + XMP_NS.length + 2 > MAX_SEG) return { ok: false, reason: 'the photo’s XMP block is full' }
  const seg = segment(pk)
  return { ok: true, buf: Buffer.concat([buf.subarray(0, s.start), seg, buf.subarray(s.end)]), offset: s.start, newLength: seg.length, oldSegment: Buffer.from(oldSegment) }
}

/** Undo of embedXmpInJpeg: the bytes the copy had before (used to verify against the original's SHA-256). */
export function restoreJpeg(buf: Buffer, r: { offset: number; newLength: number; oldSegment: Buffer }): Buffer {
  return Buffer.concat([buf.subarray(0, r.offset), r.oldSegment, buf.subarray(r.offset + r.newLength)])
}
