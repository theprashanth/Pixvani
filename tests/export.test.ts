import { describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, statSync, utimesSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { copyVerified, ExportManager, safeRel, withSuffix, REPORT_CSV, REPORT_HTML } from '../apps/desktop/electron/services/export'
import { reportCsv } from '../apps/desktop/electron/services/reports'
import { openDatabase } from '../database/connection'
import { createProject } from '../database/repositories/projects'
import { upsertDiscovered } from '../database/repositories/images'
import { replaceAutoGroups } from '../database/repositories/groups'
import { listExports, setExportStatus } from '../database/repositories/exports'
import { DEFAULT_SELECTION_PREFERENCES } from '../shared/constants'
import type { ExportProgress } from '../shared/types'

const tmp = () => mkdtempSync(path.join(tmpdir(), 'pixvani-export-'))
const finished = (m: ExportManager) => new Promise<ExportProgress>((r) => m.once('finished', r))

describe('verified copy', () => {
  it('copies byte-for-byte with the original time, never overwrites, and skips identical files', async () => {
    const src = tmp(), dst = tmp()
    const a = path.join(src, 'IMG_1.JPG'); writeFileSync(a, 'photo-one'); utimesSync(a, 1_600_000_000, 1_600_000_000)
    const r1 = await copyVerified(a, dst, 'day1/IMG_1.JPG')
    expect(r1).toMatchObject({ status: 'copied', finalRel: 'day1/IMG_1.JPG' })
    expect(readFileSync(path.join(dst, 'day1/IMG_1.JPG'), 'utf8')).toBe('photo-one')
    expect(Math.round(statSync(path.join(dst, 'day1/IMG_1.JPG')).mtimeMs / 1000)).toBe(1_600_000_000)
    expect(readFileSync(a, 'utf8')).toBe('photo-one') // source untouched
    expect((await copyVerified(a, dst, 'day1/IMG_1.JPG')).status).toBe('skipped') // resumed / re-run: identical file already there
    const b = path.join(src, 'other', 'IMG_1.JPG'); mkdirSync(path.dirname(b)); writeFileSync(b, 'a different photo')
    expect((await copyVerified(b, dst, 'day1/IMG_1.JPG')).finalRel).toBe('day1/IMG_1 (2).JPG')
    expect(readFileSync(path.join(dst, 'day1/IMG_1.JPG'), 'utf8')).toBe('photo-one') // not overwritten
    expect(readdirSync(path.join(dst, 'day1')).filter((f) => f.includes('pixvani-part'))).toEqual([])
  })
  it('keeps paths inside the export folder', () => {
    expect(safeRel('../../etc/x.jpg')).toBe('etc/x.jpg')
    expect(safeRel('a\\b/c:d.jpg')).toBe('a/b/c_d.jpg')
    expect(withSuffix('a/IMG.JPG', 3)).toBe('a/IMG (3).JPG')
  })
})

describe('export manager (migration 011)', () => {
  it('exports the kept photos, records a missing original, writes reports and resumes', async () => {
    const src = tmp(), dest = tmp()
    const db = openDatabase(':memory:')
    const p = createProject(db, { name: 'Ravi & Priya', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: src, recursive: true }], destinationPath: dest, selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
    const files = ['a/IMG_0.JPG', 'a/IMG_1.JPG', 'a/IMG_2.JPG', 'IMG_3.JPG', 'IMG_4.JPG']
    for (const [i, f] of files.entries()) { mkdirSync(path.dirname(path.join(src, f)), { recursive: true }); writeFileSync(path.join(src, f), `bytes-${i}`) }
    upsertDiscovered(db, p.id, 1, files.map((f, i) => ({ sourceId: p.sources[0].id, absPath: path.join(src, f), relPath: f, sizeBytes: 7, mtimeMs: i })))
    const ids = (db.prepare('SELECT id FROM images WHERE project_id = ? ORDER BY id').all(p.id) as { id: number }[]).map((r) => r.id)
    // IMG_0..2 are one confident group (one kept), IMG_3 and IMG_4 are unique.
    replaceAutoGroups(db, p.id, [{ kind: 'similar', representativeId: ids[1], members: ids.slice(0, 3).map((id) => ({ id, phashDistance: 0, exactOf: null })), confidence: 0.9, label: 'high', needsReview: false, metrics: { maxPhashDistance: 0, timeSpanSec: 0, size: 3 } }])
    rmSync(path.join(src, 'IMG_4.JPG')) // kept, but the original went missing

    const m = new ExportManager(db)
    const plan = await m.plan(p.id)
    expect(plan).toMatchObject({ count: 3, problems: [] })
    let done = finished(m)
    const rec = await m.start(p.id)
    const end = await done
    expect(end).toMatchObject({ state: 'done', copied: 2, failed: 1 })
    const folder = rec.folder
    expect(path.basename(folder)).toBe('Ravi & Priya – Pixvani selection')
    expect(existsSync(path.join(folder, 'a/IMG_1.JPG')) && existsSync(path.join(folder, 'IMG_3.JPG'))).toBe(true)
    expect(existsSync(path.join(folder, 'a/IMG_0.JPG'))).toBe(false) // left out
    const csv = readFileSync(path.join(folder, REPORT_CSV), 'utf8')
    expect(csv.trim().split('\r\n')).toHaveLength(6) // header + every photo
    expect(csv).toMatch(/IMG_4\.JPG.*failed.*The original file is missing/)
    expect(readFileSync(path.join(folder, REPORT_HTML), 'utf8')).toContain('Ravi &amp; Priya')

    // Resume: the missing file comes back; the failed item is retried, the rest is not copied again.
    writeFileSync(path.join(src, 'IMG_4.JPG'), 'bytes-4')
    setExportStatus(db, rec.id, 'failed')
    done = finished(m)
    await m.start(p.id, rec.id)
    expect(await done).toMatchObject({ state: 'done', copied: 3, failed: 0 })
    expect(listExports(db, p.id)[0]).toMatchObject({ status: 'done', copied: 3, failed: 0 })
    // A second export goes to a new folder; the first is left as it is.
    expect((await m.plan(p.id)).folder).toBe(path.join(dest, 'Ravi & Priya – Pixvani selection (2)'))
  })

  it('guards CSV cells against spreadsheet formulas', () => {
    const csv = reportCsv({ generatedAt: '', folder: '', mode: 'strict', totals: { photos: 1, kept: 1, leftOut: 0, undecided: 0, copied: 0, skipped: 0, failed: 0, bytes: 0 },
      rows: [{ file: '=HYPERLINK("x")', path: 'a,b', captured: '', decision: 'kept', byYou: false, review: false, reason: 'r', group: '', score: '', favourite: false, exported: '', exportedAs: '', lightroom: '', sha256: '', error: '' }] })
    expect(csv).toContain(`"'=HYPERLINK(""x"")","a,b"`)
  })
})
