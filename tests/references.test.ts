import { describe, expect, it } from 'vitest'
import { openDatabase, type Db } from '../database/connection'
import { createProject } from '../database/repositories/projects'
import { upsertDiscovered } from '../database/repositories/images'
import { clearFacialData, listPeople, rebuildPersonClusters, saveFaceResults, setPersonLabel } from '../database/repositories/faces'
import { addReference, applyReferenceLabels, listReferences, conflictingReference, removeReference } from '../database/repositories/references'
import { matchReferences, REF_MATCH } from '../apps/desktop/electron/analysis/references'
import { DEFAULT_SELECTION_PREFERENCES } from '../shared/constants'

/** Unit vector near axis `hot`, with a little person-specific noise. */
const unit = (hot: number, noise = 0, d = 128) => {
  const v = new Float32Array(d).map((_, i) => (i === hot ? 1 : 0) + (noise ? Math.sin(i * 7.3 + noise) * 0.03 : 0))
  const n = Math.hypot(...v)
  return v.map((x) => x / n)
}
const b64 = (v: Float32Array) => Buffer.from(v.buffer).toString('base64')
const blob = (v: Float32Array) => new Uint8Array(v.buffer)

describe('reference matching', () => {
  it('labels the cluster that matches a role, ignores look-alikes below the threshold and ambiguous matches', () => {
    const bride = unit(1), groom = unit(2)
    const mix = unit(1).map((x, i) => x + unit(2)[i]); const n = Math.hypot(...mix); const between = mix.map((x) => x / n) // equally close to both
    const m = matchReferences(
      [{ id: 10, embs: [unit(1, 1), unit(1, 2), unit(1, 3)] }, { id: 11, embs: [unit(2, 1), unit(2, 4)] }, { id: 12, embs: [unit(7, 1)] }, { id: 13, embs: [between] }],
      [{ label: 'bride', emb: bride }, { label: 'groom', emb: groom }])
    expect(m.get(10)?.label).toBe('bride')
    expect(m.get(11)?.label).toBe('groom')
    expect(m.has(12)).toBe(false) // a stranger
    expect(m.has(13)).toBe(false) // as close to the bride as to the groom: not decided
    expect(m.get(10)!.sim).toBeGreaterThanOrEqual(REF_MATCH)
  })

  it('several family members share one role', () => {
    const m = matchReferences([{ id: 1, embs: [unit(4, 1)] }, { id: 2, embs: [unit(5, 1)] }], [{ label: 'family', emb: unit(4) }, { label: 'family', emb: unit(5) }])
    expect([m.get(1)?.label, m.get(2)?.label]).toEqual(['family', 'family'])
  })
})

function setup(): { db: Db; pid: number } {
  const db = openDatabase(':memory:')
  const p = createProject(db, { name: 'T', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: '/tmp/src', recursive: true }], destinationPath: '/tmp/dst', selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
  upsertDiscovered(db, p.id, 1, Array.from({ length: 4 }, (_, i) => ({ sourceId: p.sources[0].id, absPath: `/tmp/src/IMG_${i}.JPG`, relPath: `IMG_${i}.JPG`, sizeBytes: 1000 + i, mtimeMs: 0 })))
  db.prepare("UPDATE images SET meta_status = 'done', hash_status = 'done', phash = '0123456789abcdef', dhash = '0123456789abcdef' WHERE project_id = ?").run(p.id)
  const ids = (db.prepare('SELECT id FROM images WHERE project_id = ? ORDER BY id').all(p.id) as { id: number }[]).map((r) => r.id)
  const face = (person: number, slot: number, noise: number) => ({ bbox: [0.1 + slot * 0.2, 0.3, 0.08, 0.1], landmarks: [0.12 + slot * 0.2, 0.33, 0.16 + slot * 0.2, 0.33, 0.14 + slot * 0.2, 0.35, 0.125 + slot * 0.2, 0.38, 0.155 + slot * 0.2, 0.38], score: 0.9, size_px: 80, roll: 0, yaw: 0, embedding: b64(unit(person, noise)) })
  saveFaceResults(db, p.id, ids.map((id, k) => ({ id, ok: true, faces: [face(1, 0, k + 1), face(2, 1, k + 1), face(6, 2, k + 1)], image_embedding: b64(unit(5, 0, 384)) })))
  rebuildPersonClusters(db, p.id)
  return { db, pid: p.id }
}

describe('reference repository (migration 008)', () => {
  it('labels matched people, re-derives on regrouping, never overrides the user, and is cleared with facial data', () => {
    const { db, pid } = setup()
    const bride = addReference(db, pid, 'bride', 'bride.jpg', null, blob(unit(1)))
    addReference(db, pid, 'groom', 'groom.jpg', null, blob(unit(2)))
    expect(applyReferenceLabels(db, pid)).toBe(2)
    const people = () => listPeople(db, pid)
    expect(people().filter((p) => p.label).map((p) => [p.label, p.labelSource]).sort()).toEqual([['bride', 'reference'], ['groom', 'reference']])
    expect(listReferences(db, pid).find((r) => r.id === bride)?.matchedPeople).toBe(1)
    // A "family" photo whose main face is the groom is caught before it is added.
    expect(conflictingReference(db, pid, 'family', blob(unit(2)))).toBe('groom')
    expect(conflictingReference(db, pid, 'groom', blob(unit(2)))).toBeNull()

    // The user relabels the groom as family and clears the bride: both stick through regrouping.
    const groomId = people().find((p) => p.label === 'groom')!.id
    const brideId = people().find((p) => p.label === 'bride')!.id
    setPersonLabel(db, groomId, 'family')
    setPersonLabel(db, brideId, null)
    applyReferenceLabels(db, pid)
    expect(people().find((p) => p.id === groomId)).toMatchObject({ label: 'family', labelSource: 'user' })
    expect(people().find((p) => p.id === brideId)?.label).toBeNull()

    // After re-clustering, reference labels come back from the references, the user's family label by vote.
    rebuildPersonClusters(db, pid)
    applyReferenceLabels(db, pid)
    expect(people().filter((p) => p.label).map((p) => [p.label, p.labelSource]).sort()).toEqual([['bride', 'reference'], ['family', 'user']])

    // Removing the bride's reference removes her label on the next apply.
    removeReference(db, bride)
    applyReferenceLabels(db, pid)
    expect(people().some((p) => p.label === 'bride')).toBe(false)

    clearFacialData(db, pid)
    expect(listReferences(db, pid)).toEqual([])
  })
})
