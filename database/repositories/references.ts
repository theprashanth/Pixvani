import type { Db } from '../connection'
import { transaction } from '../connection'
import { attachToNamedPeople, f32 } from './faces'
import { matchReferences, REF_MATCH } from '../../apps/desktop/electron/analysis/references'
import { cosine } from '../../apps/desktop/electron/analysis/faces'
import type { PersonLabel, ReferenceFace } from '../../shared/types'

export function addReference(db: Db, projectId: number, label: PersonLabel, sourceName: string, cropPath: string | null, embedding: Uint8Array): number {
  return Number(db.prepare('INSERT INTO reference_faces (project_id, label, source_name, crop_path, embedding) VALUES (?, ?, ?, ?, ?)')
    .run(projectId, label, sourceName, cropPath, embedding).lastInsertRowid)
}

/** The role of an existing reference of a different role that this face matches (e.g. the groom is the largest face
 *  in a photo added for "family"), or null. */
export function conflictingReference(db: Db, projectId: number, label: PersonLabel, embedding: Uint8Array): PersonLabel | null {
  const e = f32(embedding)
  const rows = db.prepare('SELECT label, embedding FROM reference_faces WHERE project_id = ? AND label != ?').all(projectId, label) as { label: PersonLabel; embedding: Uint8Array }[]
  let best: { label: PersonLabel; sim: number } | null = null
  for (const r of rows) { const sim = cosine(e, f32(r.embedding)); if (sim >= REF_MATCH && (!best || sim > best.sim)) best = { label: r.label, sim } }
  return best?.label ?? null
}

export function setReferenceCrop(db: Db, id: number, cropPath: string) {
  db.prepare('UPDATE reference_faces SET crop_path = ? WHERE id = ?').run(cropPath, id)
}

export function listReferences(db: Db, projectId: number): ReferenceFace[] {
  return db.prepare(`SELECT r.id, r.label, r.source_name sourceName, r.crop_path cropPath,
      (SELECT COUNT(*) FROM person_clusters c WHERE c.project_id = r.project_id AND c.label = r.label AND c.label_source = 'reference') matchedPeople
    FROM reference_faces r WHERE r.project_id = ? ORDER BY r.label, r.id`).all(projectId) as unknown as ReferenceFace[]
}

/** Deletes one reference; returns its crop path so the caller can delete the file. */
export function removeReference(db: Db, id: number): { projectId: number; cropPath: string | null } | null {
  const r = db.prepare('SELECT project_id projectId, crop_path cropPath FROM reference_faces WHERE id = ?').get(id) as { projectId: number; cropPath: string | null } | undefined
  if (!r) return null
  db.prepare('DELETE FROM reference_faces WHERE id = ?').run(id)
  return r
}

/**
 * Re-derives reference labels: clears every label that came from a reference, then labels each unlabelled cluster
 * that clearly matches a reference. Labels the user set in the People panel are never touched. Then loose faces are
 * added to the named people (attachToNamedPeople).
 */
export function applyReferenceLabels(db: Db, projectId: number): number {
  return transaction(db, () => {
    db.prepare("UPDATE person_clusters SET label = NULL, label_source = NULL WHERE project_id = ? AND label_source = 'reference'").run(projectId)
    // Faces added by matching are re-derived below; they must not sway which reference a cluster matches.
    db.prepare('UPDATE faces SET cluster_id = NULL, attached = 0 WHERE project_id = ? AND attached = 1').run(projectId)
    const refs = (db.prepare('SELECT label, embedding FROM reference_faces WHERE project_id = ?').all(projectId) as { label: PersonLabel; embedding: Uint8Array }[])
      .map((r) => ({ label: r.label, emb: f32(r.embedding) }))
    if (!refs.length) { attachToNamedPeople(db, projectId); return 0 }
    const rows = db.prepare(`SELECT c.id, f.embedding FROM person_clusters c JOIN faces f ON f.cluster_id = c.id
      WHERE c.project_id = ? AND c.label IS NULL AND c.label_source IS NULL`).all(projectId) as { id: number; embedding: Uint8Array }[]
    const by = new Map<number, Float32Array[]>()
    for (const r of rows) (by.get(r.id) ?? by.set(r.id, []).get(r.id)!).push(f32(r.embedding))
    const matches = matchReferences([...by].map(([id, embs]) => ({ id, embs })), refs)
    const set = db.prepare("UPDATE person_clusters SET label = ?, label_source = 'reference' WHERE id = ?")
    for (const [id, m] of matches) set.run(m.label, id)
    attachToNamedPeople(db, projectId)
    return matches.size
  })
}
