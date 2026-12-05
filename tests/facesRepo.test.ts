import { describe, expect, it } from 'vitest'
import { openDatabase, type Db } from '../database/connection'
import { createProject } from '../database/repositories/projects'
import { upsertDiscovered } from '../database/repositories/images'
import { getGroup, listGroups, loadDupItems, mergeGroups, replaceAutoGroups, splitGroup } from '../database/repositories/groups'
import { clearFacialData, coverFace, faceStats, facesForImages, facesOfPerson, listPeople, rebuildPersonClusters, saveFaceResults, setPersonLabel } from '../database/repositories/faces'
import { DEFAULT_SELECTION_PREFERENCES } from '../shared/constants'

const vec = (d: number, hot: number, noise = 0) => {
  const v = new Float32Array(d).map((_, i) => (i === hot ? 1 : 0) + (noise ? Math.sin(i * 7.3 + noise) * 0.03 : 0))
  const n = Math.hypot(...v)
  return Buffer.from(v.map((x) => x / n).buffer).toString('base64')
}

function setup(n: number): { db: Db; pid: number; ids: number[] } {
  const db = openDatabase(':memory:')
  const p = createProject(db, { name: 'T', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: '/tmp/src', recursive: true }], destinationPath: '/tmp/dst', selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
  upsertDiscovered(db, p.id, 1, Array.from({ length: n }, (_, i) => ({ sourceId: p.sources[0].id, absPath: `/tmp/src/IMG_${i}.JPG`, relPath: `IMG_${i}.JPG`, sizeBytes: 1000 + i, mtimeMs: 0 })))
  db.prepare("UPDATE images SET meta_status = 'done', hash_status = 'done', phash = '0123456789abcdef', dhash = '0123456789abcdef' WHERE project_id = ?").run(p.id)
  const ids = (db.prepare('SELECT id FROM images WHERE project_id = ? ORDER BY id').all(p.id) as { id: number }[]).map((r) => r.id)
  return { db, pid: p.id, ids }
}

const face = (person: number, slot: number, noise: number) => ({ bbox: [0.1 + slot * 0.2, 0.3, 0.08, 0.1], landmarks: [0.12 + slot * 0.2, 0.33, 0.16 + slot * 0.2, 0.33, 0.14 + slot * 0.2, 0.35, 0.125 + slot * 0.2, 0.38, 0.155 + slot * 0.2, 0.38], score: 0.9, size_px: 80, roll: 0, yaw: 0, embedding: vec(128, person, noise) })

describe('faces repository (migration 004)', () => {
  it('stores faces and embeddings, clusters people anonymously, keeps labels, and clears everything', () => {
    const { db, pid, ids } = setup(4)
    saveFaceResults(db, pid, ids.map((id, k) => ({ id, ok: true, faces: [face(3, 0, k + 1), face(9, 1, k + 1)], image_embedding: vec(384, 5) })))
    expect(faceStats(db, pid)).toMatchObject({ analysed: 4, faces: 8 })
    expect(rebuildPersonClusters(db, pid)).toBe(2)
    const people = listPeople(db, pid)
    expect(people.map((p) => p.photoCount)).toEqual([4, 4])
    setPersonLabel(db, people[0].id, 'bride')
    rebuildPersonClusters(db, pid)
    expect(listPeople(db, pid).filter((p) => p.label === 'bride')).toHaveLength(1) // label survives re-clustering
    const boxes = facesForImages(db, [ids[0]])[ids[0]]
    expect(boxes).toHaveLength(2)
    expect(boxes[0]).toMatchObject({ x: 0.1, y: 0.3 })
    const items = loadDupItems(db, pid)
    expect(items[0].faces).toHaveLength(2)
    expect(items[0].embedding!.length).toBe(384)

    expect(clearFacialData(db, pid)).toBe(8)
    expect(faceStats(db, pid)).toMatchObject({ analysed: 0, faces: 0, people: 0, pending: 4 })
    expect(loadDupItems(db, pid)[0].faces).toBeNull()
  })

  it('lists one person\'s clearest faces, one per photo, largest first', () => {
    const { db, pid, ids } = setup(3)
    const big = (k: number, px: number) => ({ ...face(3, 0, k + 1), size_px: px })
    // Photo 0 holds the person twice (a mirror): only the larger face counts.
    saveFaceResults(db, pid, [
      { id: ids[0], ok: true, faces: [big(0, 60), { ...big(0, 90), bbox: [0.5, 0.5, 0.1, 0.1] }], image_embedding: vec(384, 5) },
      { id: ids[1], ok: true, faces: [big(1, 150)], image_embedding: vec(384, 5) },
      { id: ids[2], ok: true, faces: [big(2, 40), face(9, 1, 3)], image_embedding: vec(384, 5) }
    ])
    rebuildPersonClusters(db, pid)
    const p = listPeople(db, pid)[0] // the most-seen person
    const got = facesOfPerson(db, p.id, 10)
    expect(got.map((f) => f.imageId)).toEqual([ids[1], ids[0], ids[2]])
    expect(got[1]).toMatchObject({ x: 0.5, y: 0.5, fileName: 'IMG_0.JPG' })
    expect(facesOfPerson(db, p.id, 1)).toHaveLength(1)
  })

  it('a person\'s picture is a clear front-facing face, not the largest detection', () => {
    const f = (size_px: number, confidence: number, yaw: number, eyes_found: number, q_sharpness = 500) => ({ size_px, confidence, yaw, eyes_found, q_sharpness })
    const faces = [f(300, 0.82, 0, 0), f(250, 0.95, 0.8, 1), f(150, 0.94, 0.1, 1), f(160, 0.93, 0.0, 1, 50), f(60, 0.95, 0, 1)]
    // 300: a doubtful detection without eyes; 250: turned away; 160: blurred. 150 is the clear front face.
    expect(coverFace(faces, [0, 1, 2, 3, 4])).toBe(2)
    expect(coverFace([f(300, 0.82, 0, 0), f(80, 0.5, 0, 0)], [0, 1])).toBe(0) // nothing clear: the best of what there is
  })

  it('only people seen clearly at least once are marked clear, and their clear face is their picture', () => {
    const { db, pid, ids } = setup(3)
    saveFaceResults(db, pid, ids.map((id, k) => ({ id, ok: true, faces: [face(3, 0, k + 1), face(9, 1, k + 1)], image_embedding: vec(384, 5) })))
    rebuildPersonClusters(db, pid)
    // Person 3 is sharp and front-facing in photo 1 only; person 9 is never sharp.
    db.prepare("UPDATE faces SET eyes_found = 1, confidence = 0.95, yaw = 0, q_sharpness = 40").run()
    const p3 = (db.prepare('SELECT f.id, f.cluster_id c FROM faces f WHERE f.image_id = ? AND f.x < 0.2').get(ids[1]) as { id: number; c: number })
    db.prepare('UPDATE faces SET q_sharpness = 300 WHERE id = ?').run(p3.id)
    db.prepare('UPDATE person_clusters SET cover_face_id = NULL').run()
    const people = listPeople(db, pid)
    const clear = people.find((p) => p.id === p3.c)!
    expect(clear).toMatchObject({ clear: true, coverFaceId: p3.id })
    expect(people.filter((p) => p.id !== p3.c).every((p) => !p.clear)).toBe(true)
  })

  it('a failed analysis is recorded as failed, and the photo still groups by hashes', () => {
    const { db, pid, ids } = setup(1)
    saveFaceResults(db, pid, [{ id: ids[0], ok: false, error: 'boom' }])
    expect(faceStats(db, pid).failed).toBe(1)
    expect(loadDupItems(db, pid)[0].faces).toBeNull()
  })

  it('merges and splits groups as locked user edits', () => {
    const { db, pid, ids } = setup(6)
    const mk = (m: number[]) => ({ kind: 'similar' as const, representativeId: m[0], members: m.map((id) => ({ id, phashDistance: 0, exactOf: null })), confidence: 0.5, label: 'medium' as const, needsReview: true, metrics: { maxPhashDistance: 0, timeSpanSec: null, size: m.length } })
    replaceAutoGroups(db, pid, [mk(ids.slice(0, 3)), mk(ids.slice(3, 6))])
    const [g1, g2] = listGroups(db, pid, { offset: 0, limit: 10 })
    const merged = getGroup(db, mergeGroups(db, [g1.id, g2.id]))!
    expect(merged.members).toHaveLength(6)
    expect(merged.manual).toBe(true)
    const nid = splitGroup(db, merged.id, [ids[4], ids[5]])
    expect(getGroup(db, nid)!.members.map((m) => m.imageId).sort()).toEqual([ids[4], ids[5]])
    expect(getGroup(db, merged.id)!.members).toHaveLength(4)
    expect(() => splitGroup(db, merged.id, getGroup(db, merged.id)!.members.map((m) => m.imageId))).toThrow()
    // Locked groups are kept when automatic grouping is replaced
    replaceAutoGroups(db, pid, [])
    expect(listGroups(db, pid, { offset: 0, limit: 10 })).toHaveLength(2)
  })
})
