import { describe, expect, it } from 'vitest'
import { cameraKey, filePrefix, formatOffset, parseOffset, shiftTime } from '../shared/cameras'
import { openDatabase } from '../database/connection'
import { createProject } from '../database/repositories/projects'
import { applyMetadata, upsertDiscovered } from '../database/repositories/images'
import { listCameras, setCameraOffset } from '../database/repositories/cameras'
import { listReviewPhotos } from '../database/repositories/selection'
import { DEFAULT_SELECTION_PREFERENCES } from '../shared/constants'

describe('camera clocks (pure)', () => {
  it('tells cameras apart by make/model, then serial or file prefix; case does not matter', () => {
    expect(filePrefix('NLN09657.ARW')).toBe('NLN')
    expect(filePrefix('_DSC0001.jpg')).toBe('_DSC')
    expect(filePrefix('0001.jpg')).toBe('')
    expect(cameraKey('SONY', 'ILCE-7M3', null, 'NLN1.JPG')).toBe(cameraKey('Sony', 'ILCE-7M3', null, 'nln2.ARW'))
    expect(cameraKey('Sony', 'ILCE-7M3', '123', 'A.JPG')).not.toBe(cameraKey('Sony', 'ILCE-7M3', '456', 'A.JPG'))
    expect(cameraKey('Sony', 'ILCE-7M3', null, 'NLN1.JPG')).not.toBe(cameraKey('Sony', 'ILCE-7M3', null, 'DSC1.JPG'))
  })

  it('shifts times across minutes, days and years, keeping fractions', () => {
    expect(shiftTime('2026-02-20T09:52:53', 200)).toBe('2026-02-20T09:56:13')
    expect(shiftTime('2026-12-31T23:59:30.25', 45)).toBe('2027-01-01T00:00:15.25')
    expect(shiftTime('2026-03-01T00:00:10', -20)).toBe('2026-02-28T23:59:50')
    expect(shiftTime(null, 60)).toBeNull()
    expect(shiftTime('2026-02-20T09:52:53', 0)).toBe('2026-02-20T09:52:53')
  })

  it('reads and writes corrections', () => {
    expect(formatOffset(200)).toBe('+0:03:20')
    expect(formatOffset(-3600)).toBe('−1:00:00')
    expect(formatOffset(0)).toBe('0:00:00')
    expect(parseOffset('+0:03:20')).toBe(200)
    expect(parseOffset('-1:00:00')).toBe(-3600)
    expect(parseOffset('−1:00:00')).toBe(-3600)
    expect(parseOffset('3:20')).toBe(200)
    expect(parseOffset('+5m')).toBe(300)
    expect(parseOffset('-2h')).toBe(-7200)
    expect(parseOffset('-90')).toBe(-90)
    expect(parseOffset('')).toBe(0)
    expect(parseOffset('1:75')).toBeNull()
    expect(parseOffset('soon')).toBeNull()
    for (const s of [0, 59, 200, -3600, 86_399]) expect(parseOffset(formatOffset(s))).toBe(s)
  })
})

function setup(files: string[]) {
  const db = openDatabase(':memory:')
  const p = createProject(db, { name: 'T', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: '/tmp/src', recursive: true }], destinationPath: '/tmp/dst', selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
  upsertDiscovered(db, p.id, 1, files.map((f, i) => ({ sourceId: p.sources[0].id, absPath: `/tmp/src/${f}`, relPath: f, sizeBytes: 1000 + i, mtimeMs: 0 })))
  const id = (f: string) => (db.prepare('SELECT id FROM images WHERE filename = ?').get(f) as { id: number }).id
  return { db, pid: p.id, id }
}

describe('camera clocks (repository)', () => {
  it('corrects one camera, keeps the camera time, survives re-reading metadata and orders photos by the corrected time', () => {
    const { db, pid, id } = setup(['A1.JPG', 'A2.JPG', 'B1.JPG'])
    const meta = (f: string, t: string, make: string) => ({ id: id(f), ok: true, width: 10, height: 10, capture_time: t, camera_make: make, camera_model: 'ILCE-7M3', body_serial: null })
    applyMetadata(db, [meta('A1.JPG', '2026-02-20T10:00:00', 'SONY'), meta('A2.JPG', '2026-02-20T10:02:00', 'Sony'), meta('B1.JPG', '2026-02-20T09:58:30', 'SONY')], () => '/tmp/t.jpg')
    const cams = listCameras(db, pid)
    expect(cams.map((c) => [c.prefix, c.photos])).toEqual([['A', 2], ['B', 1]])
    // Camera B's clock was 2½ minutes behind: B1 was really taken after A1.
    expect(listReviewPhotos(db, pid).map((r) => r.filename)).toEqual(['B1.JPG', 'A1.JPG', 'A2.JPG'])
    setCameraOffset(db, pid, cams[1].key, 150)
    expect(listReviewPhotos(db, pid).map((r) => r.filename)).toEqual(['A1.JPG', 'B1.JPG', 'A2.JPG'])
    const row = () => db.prepare('SELECT capture_time c, camera_time t FROM images WHERE id = ?').get(id('B1.JPG')) as { c: string; t: string }
    expect(row()).toEqual({ c: '2026-02-20T10:01:00', t: '2026-02-20T09:58:30' })
    expect(listCameras(db, pid)[1]).toMatchObject({ offsetS: 150, first: '2026-02-20T10:01:00' })
    // Metadata read again (a rescan): the correction is applied again, the camera time stays the camera's.
    applyMetadata(db, [meta('B1.JPG', '2026-02-20T09:58:30', 'SONY')], () => '/tmp/t.jpg')
    expect(row()).toEqual({ c: '2026-02-20T10:01:00', t: '2026-02-20T09:58:30' })
    setCameraOffset(db, pid, cams[1].key, 0)
    expect(row().c).toBe('2026-02-20T09:58:30')
  })
})

describe('photos of one person', () => {
  it('lists the people in each photo; a RAW twin has the people of its JPEG', () => {
    const { db, pid, id } = setup(['IMG_1.JPG', 'IMG_1.ARW', 'IMG_2.JPG', 'IMG_3.JPG'])
    const person = (n: number) => Number(db.prepare('INSERT INTO person_clusters (project_id, face_count) VALUES (?, ?)').run(pid, n).lastInsertRowid)
    const a = person(2), b = person(1)
    const face = (f: string, c: number | null) => db.prepare(`INSERT INTO faces (image_id, project_id, x, y, w, h, confidence, size_px, landmarks_json, embedding, cluster_id)
      VALUES (?, ?, 0.1, 0.1, 0.1, 0.1, 0.9, 80, '[]', x'00', ?)`).run(id(f), pid, c)
    face('IMG_1.JPG', a); face('IMG_1.JPG', b); face('IMG_2.JPG', a); face('IMG_2.JPG', a); face('IMG_3.JPG', null)
    const rows = new Map(listReviewPhotos(db, pid).map((r) => [r.filename, r.people.sort((x, y) => x - y)]))
    expect(rows.get('IMG_1.JPG')).toEqual([a, b].sort((x, y) => x - y))
    expect(rows.get('IMG_1.ARW')).toEqual([a, b].sort((x, y) => x - y))
    expect(rows.get('IMG_2.JPG')).toEqual([a])
    expect(rows.get('IMG_3.JPG')).toEqual([])
  })
})
