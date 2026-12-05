import { describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { embedXmpInJpeg, keywords, needsSidecar, restoreJpeg, sidecarRel, sidecarXmp, XMP_NS, type PhotoMeta } from '../apps/desktop/electron/services/xmp'
import { copyVerified, ExportManager, writeSidecar, REPORT_CSV } from '../apps/desktop/electron/services/export'
import { openDatabase } from '../database/connection'
import { createProject } from '../database/repositories/projects'
import { upsertDiscovered } from '../database/repositories/images'
import { DEFAULT_SELECTION_PREFERENCES } from '../shared/constants'
import type { ExportProgress } from '../shared/types'

const tmp = () => mkdtempSync(path.join(tmpdir(), 'pixvani-xmp-'))
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const meta = (m: Partial<PhotoMeta> = {}): PhotoMeta => ({ favourite: true, review: true, people: ['groom', 'bride'], groupId: 12, ...m })

const seg = (marker: number, payload: Buffer) => { const h = Buffer.from([0xff, marker, 0, 0]); h.writeUInt16BE(payload.length + 2, 2); return Buffer.concat([h, payload]) }
/** A minimal JPEG: SOI, Exif APP1, optional XMP APP1, APP2 (MPF), DQT, SOS + scan data, EOI. */
function jpeg(xmp?: string): Buffer {
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe1, Buffer.from('Exif\0\0II*\0exif-data')),
    ...(xmp != null ? [seg(0xe1, Buffer.concat([XMP_NS, Buffer.from(xmp)]))] : []),
    seg(0xe2, Buffer.from('MPF\0mpf-data')),
    seg(0xdb, Buffer.alloc(65, 1)),
    seg(0xda, Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])), Buffer.from('scan-data-\xff\x00-more'), Buffer.from([0xff, 0xd9]),
    Buffer.from('trailing preview image') // MPF secondary image after EOI
  ])
}
/** The camera's own XMP: a 0 rating plus lots of padding (as Sony writes it). */
const cameraXmp = (rating = '0', extra = '') => `<?xpacket begin='﻿' id='W5M0MpCehiHzreSzNTczkc9d'?>
<x:xmpmeta xmlns:x='adobe:ns:meta/' x:xmptk=''>
<rdf:RDF xmlns:rdf='http://www.w3.org/1999/02/22-rdf-syntax-ns#'>
 <rdf:Description rdf:about=''
  xmlns:xmp='http://ns.adobe.com/xap/1.0/'>
  <xmp:Rating>${rating}</xmp:Rating>${extra}
 </rdf:Description>
</rdf:RDF>
</x:xmpmeta>${' '.repeat(5000)}<?xpacket end='w'?>`

describe('XMP packet', () => {
  it('has rating, label and keywords, escaped', () => {
    const x = sidecarXmp(meta())
    expect(x).toContain('<xmp:Rating>5</xmp:Rating>')
    expect(x).toContain('<xmp:Label>Yellow</xmp:Label>')
    expect(x).toContain('<rdf:li>Pixvani|People|Bride</rdf:li>')
    expect(x).toContain('<rdf:li>Pixvani|Groups|Group 12</rdf:li>')
    expect(keywords(meta()).flat).toEqual(['Pixvani', 'Bride', 'Groom', 'Group 12'])
    const plain = sidecarXmp(meta({ favourite: false, review: false, people: [], groupId: null }))
    expect(plain).not.toContain('Rating')
    expect(plain).not.toContain('Label')
    expect(plain).toContain('<rdf:li>Pixvani</rdf:li>')
  })
  it('names sidecars like Lightroom and only for proprietary RAW', () => {
    expect(sidecarRel('day1/NLN0001 (2).ARW')).toBe('day1/NLN0001 (2).xmp')
    expect(sidecarRel('a.b/IMG')).toBe('a.b/IMG.xmp')
    expect(needsSidecar('x.ARW') && needsSidecar('x.cr3') && needsSidecar('x.NEF')).toBe(true)
    expect(needsSidecar('x.dng') || needsSidecar('x.JPG') || needsSidecar('x.heic')).toBe(false)
  })
})

describe('XMP in JPEG copies', () => {
  it('adds a segment after Exif when there is none, and restores to the original bytes', () => {
    const src = jpeg()
    const r = embedXmpInJpeg(src, meta())
    if (!r.ok) throw new Error(r.reason)
    expect(r.offset).toBe(2 + 4 + 'Exif\0\0II*\0exif-data'.length) // after Exif, before MPF
    expect(r.buf.subarray(r.offset + 4, r.offset + 4 + XMP_NS.length).equals(XMP_NS)).toBe(true)
    expect(r.buf.toString('latin1')).toContain('<xmp:Rating>5</xmp:Rating>')
    expect(sha(restoreJpeg(r.buf, r))).toBe(sha(src))
    expect(r.buf.subarray(r.buf.length - 22).toString()).toBe('trailing preview image')
  })
  it('merges into the camera XMP, drops its 0 rating and keeps the segment size', () => {
    const src = jpeg(cameraXmp())
    const r = embedXmpInJpeg(src, meta())
    if (!r.ok) throw new Error(r.reason)
    expect(r.buf.length).toBe(src.length) // fits in the padding: nothing after it moves
    const text = r.buf.toString('utf8')
    expect(text.match(/Rating>/g)).toHaveLength(2) // one open + one close tag: only Pixvani's 5
    expect(text).toContain("xmlns:x='adobe:ns:meta/'")
    expect(sha(restoreJpeg(r.buf, r))).toBe(sha(src))
    // A second pass sees Pixvani's own rating and leaves the photo alone.
    expect(embedXmpInJpeg(r.buf, meta()).ok).toBe(false)
  })
  it('never overwrites an existing rating, label or keywords', () => {
    expect(embedXmpInJpeg(jpeg(cameraXmp('3')), meta())).toMatchObject({ ok: false, reason: 'the photo already has a rating, label or keywords' })
    expect(embedXmpInJpeg(jpeg(cameraXmp('0', '<dc:subject><rdf:Bag><rdf:li>x</rdf:li></rdf:Bag></dc:subject>')), meta()).ok).toBe(false)
    expect(embedXmpInJpeg(Buffer.from('not a jpeg'), meta())).toMatchObject({ ok: false, reason: 'Not a JPEG file' })
  })
})

describe('copies with metadata', () => {
  it('embeds into the copy only and recognises an earlier copy with metadata', async () => {
    const src = tmp(), dst = tmp()
    const a = path.join(src, 'IMG_1.JPG'), bytes = jpeg(cameraXmp()); writeFileSync(a, bytes)
    const t = (b: Buffer) => embedXmpInJpeg(b, meta())
    const r1 = await copyVerified(a, dst, 'IMG_1.JPG', t)
    expect(r1).toMatchObject({ status: 'copied', embedded: true, sha256: sha(bytes) })
    expect(readFileSync(a).equals(bytes)).toBe(true) // original untouched
    expect(readFileSync(path.join(dst, 'IMG_1.JPG')).toString()).toContain('Pixvani|People|Bride')
    // Re-run / crash before progress was saved: no "(2)" duplicate.
    expect(await copyVerified(a, dst, 'IMG_1.JPG', t)).toMatchObject({ status: 'skipped', finalRel: 'IMG_1.JPG', embedded: true })
    // Not a JPEG after all: copied unchanged, with the reason.
    const b = path.join(src, 'odd.jpg'); writeFileSync(b, 'not really a jpeg')
    expect(await copyVerified(b, dst, 'odd.jpg', t)).toMatchObject({ status: 'copied', embedded: false, note: 'skipped: Not a JPEG file' })
    expect(readFileSync(path.join(dst, 'odd.jpg'), 'utf8')).toBe('not really a jpeg')
  })
  it('writes sidecars without ever overwriting', async () => {
    const dst = tmp(); mkdirSync(path.join(dst, 'd')) // the RAW copy's folder
    expect(await writeSidecar(dst, 'd/IMG (2).ARW', 'x1')).toBe('sidecar')
    expect(readFileSync(path.join(dst, 'd/IMG (2).xmp'), 'utf8')).toBe('x1')
    expect(await writeSidecar(dst, 'd/IMG (2).ARW', 'x1')).toBe('sidecar') // identical: already done
    expect(await writeSidecar(dst, 'd/IMG (2).ARW', 'x2')).toBe('skipped: a different .xmp file is already there')
    expect(readFileSync(path.join(dst, 'd/IMG (2).xmp'), 'utf8')).toBe('x1')
  })
})

describe('export with Lightroom metadata (migration 012)', () => {
  it('writes RAW sidecars and JPEG metadata, reports them, and resumes with the same options', async () => {
    const src = tmp(), dest = tmp()
    const db = openDatabase(':memory:')
    const p = createProject(db, { name: 'Lr', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: src, recursive: true }], destinationPath: dest, selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
    const files: [string, Buffer][] = [['IMG_1.ARW', Buffer.from('raw-bytes')], ['IMG_1.JPG', jpeg(cameraXmp())], ['IMG_2.JPG', jpeg()], ['IMG_3.PNG', Buffer.from('png')]]
    for (const [f, b] of files) writeFileSync(path.join(src, f), b)
    upsertDiscovered(db, p.id, 1, files.map(([f, b], i) => ({ sourceId: p.sources[0].id, absPath: path.join(src, f), relPath: f, sizeBytes: b.length, mtimeMs: i })))
    const id = (f: string) => (db.prepare('SELECT id FROM images WHERE filename = ?').get(f) as { id: number }).id
    db.prepare('INSERT INTO favourites (image_id, project_id) VALUES (?, ?)').run(id('IMG_1.ARW'), p.id)

    const m = new ExportManager(db)
    const finished = () => new Promise<ExportProgress>((r) => m.once('finished', r))
    let done = finished()
    const rec = await m.start(p.id, undefined, { xmpSidecars: true, xmpEmbed: true })
    expect(await done).toMatchObject({ state: 'done', copied: 4, failed: 0 })
    expect(rec).toMatchObject({ xmpSidecars: true, xmpEmbed: true })
    const f = rec.folder
    expect(readFileSync(path.join(f, 'IMG_1.xmp'), 'utf8')).toContain('<xmp:Rating>5</xmp:Rating>')
    expect(readFileSync(path.join(f, 'IMG_2.JPG')).toString('latin1')).toContain('http://ns.adobe.com/xap/1.0/')
    expect(existsSync(path.join(f, 'IMG_3.xmp'))).toBe(false)
    for (const [file, b] of files) expect(readFileSync(path.join(src, file)).equals(b)).toBe(true) // sources unchanged
    const csv = readFileSync(path.join(f, REPORT_CSV), 'utf8')
    expect(csv).toMatch(/IMG_1\.ARW.*\.xmp sidecar/)
    expect(csv).toMatch(/IMG_2\.JPG.*in the JPEG copy/)

    // Resume after a crash that lost the sidecar and the progress: the copy is "already there", the sidecar comes back.
    db.prepare("UPDATE export_items SET status = 'pending', meta = NULL").run()
    db.prepare("UPDATE exports SET status = 'paused'").run()
    rmSync(path.join(f, 'IMG_1.xmp'))
    done = finished()
    await m.start(p.id, rec.id, { xmpSidecars: false, xmpEmbed: false }) // ignored: a resume keeps its own options
    expect(await done).toMatchObject({ state: 'done', skipped: 4, failed: 0 })
    expect(existsSync(path.join(f, 'IMG_1.xmp'))).toBe(true)
    expect(existsSync(path.join(f, 'IMG_2 (2).JPG'))).toBe(false)

    // Default options: sidecars on, JPEG copies unchanged.
    done = finished()
    const rec2 = await m.start(p.id)
    await done
    expect(rec2).toMatchObject({ xmpSidecars: true, xmpEmbed: false })
    expect(readFileSync(path.join(rec2.folder, 'IMG_2.JPG')).equals(files[2][1])).toBe(true)
  })
})

describe('stars and colour labels', () => {
  it("the photographer's own marks win over Pixvani's suggestions", async () => {
    const { ratingAndLabel, sidecarXmp } = await import('../apps/desktop/electron/services/xmp')
    const base = { favourite: true, review: true, people: [], groupId: null }
    expect(ratingAndLabel(base)).toEqual({ rating: 5, label: 'Yellow' })
    expect(ratingAndLabel({ ...base, rating: 3, color: 'green' })).toEqual({ rating: 3, label: 'Green' })
    expect(ratingAndLabel({ ...base, favourite: false, review: false })).toEqual({ rating: 0, label: null })
    const x = sidecarXmp({ ...base, rating: 2, color: 'red' })
    expect(x).toContain('<xmp:Rating>2</xmp:Rating>')
    expect(x).toContain('<xmp:Label>Red</xmp:Label>')
    expect(x).not.toContain('Yellow')
  })
})
