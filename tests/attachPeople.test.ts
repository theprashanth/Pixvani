import { describe, expect, it } from 'vitest'
import { openDatabase } from '../database/connection'
import { createProject } from '../database/repositories/projects'
import { upsertDiscovered } from '../database/repositories/images'
import { attachToNamedPeople, identifyBatch, identifyPending, listPeople, rebuildPersonClusters, saveFaceResults, saveIdentifyResults, setPersonLabel } from '../database/repositories/faces'
import { ATTACH_SIM, attachToPeople, type LooseFace, type NamedPerson } from '../apps/desktop/electron/analysis/faces'
import { DEFAULT_SELECTION_PREFERENCES } from '../shared/constants'

/** A unit vector mostly along `hot`, tilted towards `tilt` by `t` (cosine to the pure `hot` vector = cos(atan(t))). */
const unit = (d: number, hot: number, tilt = -1, t = 0) => {
  const v = new Float32Array(d); v[hot] = 1; if (tilt >= 0) v[tilt] = t
  const n = Math.hypot(...v); return v.map((x) => x / n)
}
const b64 = (v: Float32Array) => Buffer.from(v.buffer).toString('base64')

describe('attachToPeople (pure)', () => {
  const bride: NamedPerson = { clusterId: 10, label: 'bride', faceCount: 5, embs: Array.from({ length: 5 }, () => unit(16, 0)) }
  const bride2: NamedPerson = { clusterId: 11, label: 'bride', faceCount: 2, embs: [unit(16, 0), unit(16, 0)] }
  const aunt: NamedPerson = { clusterId: 20, label: 'family', faceCount: 4, embs: Array.from({ length: 4 }, () => unit(16, 1)) }
  const face = (id: number, imageId: number, emb: Float32Array, sizePx = 60): LooseFace => ({ id, imageId, sizePx, emb })

  it('adds a clear match to the person (the bride\'s largest cluster); leaves weak, small and ambiguous faces', () => {
    const out = attachToPeople([bride, bride2, aunt], [
      face(1, 100, unit(16, 0, 5, 0.5)), // cos ≈ 0.89 to the bride
      face(2, 101, unit(16, 0, 5, 3)), // cos ≈ 0.32: below the line
      face(3, 102, unit(16, 0), 20), // too small
      face(4, 103, unit(16, 0, 1, 1)) // halfway between the bride and the aunt: ambiguous
    ], new Map())
    expect([...out]).toEqual([[1, 10]])
    expect(Math.cos(Math.atan(3))).toBeLessThan(ATTACH_SIM)
  })

  it('a person appears once per photo: not where they already are, and only the best of two loose faces', () => {
    const out = attachToPeople([bride, aunt], [face(1, 100, unit(16, 0, 5, 0.2)), face(2, 100, unit(16, 0, 5, 0.6)), face(3, 101, unit(16, 0))], new Map([[101, new Set([10])]]))
    expect([...out]).toEqual([[1, 10]])
  })

  it('needs a few faces of a person', () => {
    expect(attachToPeople([{ ...bride, embs: bride.embs.slice(0, 2) }], [face(1, 100, unit(16, 0))], new Map()).size).toBe(0)
  })

  it('attaches only to the bride and the groom; other named people only compete', () => {
    const groom: NamedPerson = { clusterId: 30, label: 'groom', faceCount: 3, embs: Array.from({ length: 3 }, () => unit(16, 2)) }
    expect([...attachToPeople([bride, groom, aunt], [face(1, 100, unit(16, 1)), face(2, 101, unit(16, 2, 5, 0.3))], new Map())]).toEqual([[2, 30]])
  })
})

describe('attaching in the database', () => {
  it('stores ArcFace embeddings, adds loose faces to named people, and re-derives them when labels change', () => {
    const db = openDatabase(':memory:')
    const p = createProject(db, { name: 'T', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: '/tmp/src', recursive: true }], destinationPath: '/tmp/dst', selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
    upsertDiscovered(db, p.id, 1, Array.from({ length: 6 }, (_, i) => ({ sourceId: p.sources[0].id, absPath: `/tmp/src/IMG_${i}.JPG`, relPath: `IMG_${i}.JPG`, sizeBytes: 1000 + i, mtimeMs: 0 })))
    db.prepare("UPDATE images SET meta_status = 'done' WHERE project_id = ?").run(p.id)
    const ids = (db.prepare('SELECT id FROM images ORDER BY id').all() as { id: number }[]).map((r) => r.id)
    const lm = [0.4, 0.4, 0.5, 0.4, 0.45, 0.45, 0.42, 0.5, 0.48, 0.5]
    // Photos 0–3: the bride facing the camera (clustered). Photo 4: her profile (SFace says someone else, too turned to
    // cluster), photo 5: a stranger. ArcFace knows the profile is her.
    const f = (sf: Float32Array, arc: Float32Array | null, yaw = 0) => ({ bbox: [0.3, 0.3, 0.2, 0.2], landmarks: lm, score: 0.95, size_px: 80, roll: 0, yaw, embedding: b64(sf), ...(arc ? { arc: b64(arc) } : {}) })
    saveFaceResults(db, p.id, [
      ...ids.slice(0, 4).map((id) => ({ id, ok: true, faces: [f(unit(128, 0), unit(512, 0))] })),
      { id: ids[4], ok: true, faces: [f(unit(128, 7), null, 0.9)] },
      { id: ids[5], ok: true, faces: [f(unit(128, 9), unit(512, 9), 0.9)] }
    ])
    expect(identifyPending(db, p.id)).toBe(1)
    const batch = identifyBatch(db, p.id, 0, 8)
    expect(batch.map((b) => [b.id, b.faces.length, b.faces[0].landmarks])).toEqual([[ids[4], 1, lm]])
    saveIdentifyResults(db, [{ id: ids[4], ok: true, faces: [{ id: batch[0].faces[0].id, arc: b64(unit(512, 0, 3, 0.3)) }] }], new Map())
    expect(identifyPending(db, p.id)).toBe(0)

    rebuildPersonClusters(db, p.id)
    const bride = listPeople(db, p.id)[0]
    expect(bride.photoCount).toBe(4)
    expect(attachToNamedPeople(db, p.id)).toBe(0) // nobody named yet
    setPersonLabel(db, bride.id, 'bride') // naming her adds her profile
    expect(listPeople(db, p.id).find((x) => x.id === bride.id)!.photoCount).toBe(5)
    setPersonLabel(db, bride.id, null) // and un-naming takes it away again
    expect(listPeople(db, p.id).find((x) => x.id === bride.id)!.photoCount).toBe(4)
    setPersonLabel(db, bride.id, 'bride')
    rebuildPersonClusters(db, p.id) // re-clustering clears attachments; they come back when labels are applied
    expect((db.prepare('SELECT COUNT(*) n FROM faces WHERE attached = 1').get() as { n: number }).n).toBe(0)
    expect(attachToNamedPeople(db, p.id)).toBe(1)
  })

  it('a photo the engine could not read is not asked again; one whose file is missing is', () => {
    const db = openDatabase(':memory:')
    const p = createProject(db, { name: 'T', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: '/tmp/src', recursive: true }], destinationPath: '/tmp/dst', selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
    upsertDiscovered(db, p.id, 1, [0, 1].map((i) => ({ sourceId: p.sources[0].id, absPath: `/tmp/src/IMG_${i}.JPG`, relPath: `IMG_${i}.JPG`, sizeBytes: 1000 + i, mtimeMs: 0 })))
    const ids = (db.prepare('SELECT id FROM images ORDER BY id').all() as { id: number }[]).map((r) => r.id)
    saveFaceResults(db, p.id, ids.map((id) => ({ id, ok: true, faces: [{ bbox: [0.3, 0.3, 0.2, 0.2], landmarks: [0.4, 0.4, 0.5, 0.4, 0.45, 0.45, 0.42, 0.5, 0.48, 0.5], score: 0.95, size_px: 80, roll: 0, yaw: 0, embedding: b64(unit(128, 0)) }] })))
    const asked = new Map(identifyBatch(db, p.id, 0, 8).map((b) => [b.id, b.faces.map((f) => f.id)]))
    saveIdentifyResults(db, [{ id: ids[0], ok: false }, { id: ids[1], ok: false, missing: true }], asked)
    expect(identifyBatch(db, p.id, 0, 8).map((b) => b.id)).toEqual([ids[1]])
  })
})
