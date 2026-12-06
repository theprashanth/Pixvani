import type { FaceBox, PersonCluster, PersonFace, PersonLabel } from '../../shared/types'
import { ATTACH_MIN_PX, attachToPeople, clusterPeople, eyeRatio } from '../../apps/desktop/electron/analysis/faces'
import { transaction, type Db } from '../connection'
import { faceStates, type QFace } from '../../apps/desktop/electron/analysis/quality'

export interface EngineFace { bbox: number[]; landmarks: number[]; score: number; size_px: number; roll: number; yaw: number; embedding: string; arc?: string }
export interface FaceResult { id: number; ok: boolean; faces?: EngineFace[]; image_embedding?: string; error?: string; missing?: boolean; models_missing?: boolean }

/** Copies a SQLite BLOB into an aligned Float32Array. */
export function f32(blob: Uint8Array): Float32Array {
  const copy = new Uint8Array(blob.byteLength)
  copy.set(blob)
  return new Float32Array(copy.buffer)
}

/** Stores one batch of engine face results. A re-analysed photo replaces its previous faces. */
export function saveFaceResults(db: Db, projectId: number, results: FaceResult[]): { ok: number; failed: number } {
  let ok = 0, failed = 0
  const del = db.prepare('DELETE FROM faces WHERE image_id = ?')
  const ins = db.prepare('INSERT INTO faces (image_id, project_id, x, y, w, h, confidence, size_px, roll, yaw, landmarks_json, embedding, arc_embedding) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  const done = db.prepare("UPDATE images SET face_status = 'done', quality_status = 'pending', face_count = ?, image_embedding = ? WHERE id = ? AND project_id = ?")
  const fail = db.prepare("UPDATE images SET face_status = 'failed' WHERE id = ? AND project_id = ?")
  transaction(db, () => {
    for (const r of results) {
      if (!r.ok) { fail.run(r.id, projectId); failed++; continue }
      del.run(r.id)
      for (const f of r.faces ?? []) {
        ins.run(r.id, projectId, f.bbox[0], f.bbox[1], f.bbox[2], f.bbox[3], f.score, f.size_px, f.roll, f.yaw, JSON.stringify(f.landmarks), Buffer.from(f.embedding, 'base64'), f.arc ? Buffer.from(f.arc, 'base64') : null)
      }
      done.run(r.faces?.length ?? 0, r.image_embedding ? Buffer.from(r.image_embedding, 'base64') : null, r.id, projectId)
      ok++
    }
  })
  return { ok, failed }
}

/**
 * Rebuilds anonymous person clusters for a project. User labels survive: a new cluster inherits the
 * label of the old labelled cluster most of its faces belonged to.
 */
type ClusterRow = { id: number; image_id: number; embedding: Uint8Array; size_px: number; confidence: number; eyes_found: number | null; q_sharpness: number | null; yaw: number | null; roll: number | null; w: number; landmarks_json: string; width: number | null; height: number | null; cluster_id: number | null; label: string | null; label_source: string | null }
export type ClusterInput = Parameters<typeof clusterPeople>[0]

/** Reads a project's faces for person clustering (DB side; clustering itself may run in a worker). */
export function loadClusterInput(db: Db, projectId: number): { rows: ClusterRow[]; input: ClusterInput } {
  const rows = db.prepare(`SELECT f.id, f.image_id, f.embedding, f.size_px, f.confidence, f.eyes_found, f.q_sharpness, f.yaw, f.roll, f.w, f.landmarks_json, i.width, i.height, f.cluster_id, c.label, c.label_source
      FROM faces f JOIN images i ON i.id = f.image_id LEFT JOIN person_clusters c ON c.id = f.cluster_id WHERE f.project_id = ? ORDER BY f.id`)
    .all(projectId) as ClusterRow[]
  return {
    rows,
    input: rows.map((f) => ({
      emb: f32(f.embedding), sizePx: f.size_px, imageId: f.image_id, score: f.confidence, yaw: f.yaw ?? 0, roll: f.roll ?? 0,
      eyeRatio: eyeRatio(JSON.parse(f.landmarks_json), f.w, f.width && f.height ? f.width / f.height : 1)
    }))
  }
}

export function rebuildPersonClusters(db: Db, projectId: number): number {
  const { rows, input } = loadClusterInput(db, projectId)
  return writePersonClusters(db, projectId, rows, clusterPeople(input))
}

/** A clear face: eyes found, a confident detection, facing the camera, big and sharp enough to recognise. Checked by eye on
 *  the real project (2026-12-05): the weakest faces passing this are still clear; 92 of 226 people have one. */
export const CLEAR_FACE = { minPx: 48, minSharp: 100, minConf: 0.9, maxYaw: 0.35 }
const CLEAR_SQL = `eyes_found = 1 AND confidence >= ${CLEAR_FACE.minConf} AND ABS(COALESCE(yaw, 0)) <= ${CLEAR_FACE.maxYaw} AND size_px >= ${CLEAR_FACE.minPx} AND q_sharpness >= ${CLEAR_FACE.minSharp}`
export const isClearFace = (f: CoverCandidate) => f.eyes_found === 1 && f.confidence >= CLEAR_FACE.minConf && Math.abs(f.yaw ?? 0) <= CLEAR_FACE.maxYaw
  && f.size_px >= CLEAR_FACE.minPx && (f.q_sharpness ?? 0) >= CLEAR_FACE.minSharp

export interface CoverCandidate { size_px: number; confidence: number; yaw: number | null; eyes_found?: number | null; q_sharpness?: number | null }
/** The face shown for a person: a clear, front-facing face (eyes found, confident detection, not turned), the largest
 *  and sharpest of those. The largest face alone is often a false detection (a garment) or a turned or blurred face.
 *  Falls back step by step when a person has no such face. */
export function coverFace(faces: CoverCandidate[], idx: number[]): number {
  const tiers: ((f: CoverCandidate) => boolean)[] = [
    isClearFace,
    (f) => f.eyes_found === 1 && f.confidence >= 0.9 && Math.abs(f.yaw ?? 0) <= 0.35,
    (f) => f.eyes_found === 1 && f.confidence >= 0.8,
    (f) => f.confidence >= 0.8,
    () => true
  ]
  const score = (f: CoverCandidate) => f.size_px * Math.sqrt(Math.max(1, Math.min(800, f.q_sharpness ?? 400)))
  for (const ok of tiers) {
    const c = idx.filter((i) => ok(faces[i]))
    if (c.length) return c.reduce((b, i) => (score(faces[i]) > score(faces[b]) ? i : b), c[0])
  }
  return idx[0]
}

/** Stores a clustering result. User labels survive by majority vote of the faces' previous clusters. */
export function writePersonClusters(db: Db, projectId: number, faces: ClusterRow[], assignment: number[]): number {
  return transaction(db, () => {
    db.prepare('UPDATE faces SET cluster_id = NULL, attached = 0 WHERE project_id = ?').run(projectId)
    db.prepare('DELETE FROM person_clusters WHERE project_id = ?').run(projectId)
    const byCluster = new Map<number, number[]>()
    assignment.forEach((k, i) => { if (k >= 0) (byCluster.get(k) ?? byCluster.set(k, []).get(k)!).push(i) })
    const ins = db.prepare('INSERT INTO person_clusters (project_id, label, label_source, face_count, cover_face_id) VALUES (?, ?, ?, ?, ?)')
    const set = db.prepare('UPDATE faces SET cluster_id = ? WHERE id = ?')
    let n = 0
    for (const idx of byCluster.values()) {
      if (idx.length < 2) continue // a person seen once is not a cluster
      const votes = new Map<string, number>()
      // Only the user's own labels carry over; reference labels are re-derived after clustering (applyReferenceLabels).
      for (const i of idx) if (faces[i].label && faces[i].label_source !== 'reference') votes.set(faces[i].label!, (votes.get(faces[i].label!) ?? 0) + 1)
      const top = [...votes].sort((a, b) => b[1] - a[1])[0]
      const label = top && top[1] * 2 > idx.length ? top[0] : null
      const cover = coverFace(faces, idx)
      const cid = Number(ins.run(projectId, label, label ? 'user' : null, idx.length, faces[cover].id).lastInsertRowid)
      for (const i of idx) set.run(cid, faces[i].id)
      n++
    }
    return n
  })
}

/** Photos whose faces (big enough to recognise) still need an ArcFace embedding: id, path and the faces' landmarks. */
export function identifyBatch(db: Db, projectId: number, afterId: number, limit: number): { id: number; path: string; faces: { id: number; landmarks: number[] }[] }[] {
  const imgs = db.prepare(`SELECT DISTINCT i.id, i.abs_path path FROM images i JOIN faces f ON f.image_id = i.id
    WHERE i.project_id = ? AND i.id > ? AND f.arc_embedding IS NULL AND f.size_px >= ? ORDER BY i.id LIMIT ?`).all(projectId, afterId, ATTACH_MIN_PX, limit) as { id: number; path: string }[]
  const faces = db.prepare('SELECT id, landmarks_json lm FROM faces WHERE image_id = ? AND arc_embedding IS NULL AND size_px >= ?')
  return imgs.map((i) => ({ ...i, faces: (faces.all(i.id, ATTACH_MIN_PX) as { id: number; lm: string }[]).map((f) => ({ id: f.id, landmarks: JSON.parse(f.lm) as number[] })) }))
}

export const identifyPending = (db: Db, projectId: number) =>
  (db.prepare('SELECT COUNT(DISTINCT image_id) n FROM faces WHERE project_id = ? AND arc_embedding IS NULL AND size_px >= ?').get(projectId, ATTACH_MIN_PX) as { n: number }).n

/** Stores ArcFace embeddings. A photo that failed (not a missing model) gets empty blobs, so it is not retried every run. */
export function saveIdentifyResults(db: Db, results: { id: number; ok: boolean; faces?: { id: number; arc: string }[]; missing?: boolean }[], asked: Map<number, number[]>): { ok: number; failed: number } {
  let ok = 0, failed = 0
  const set = db.prepare('UPDATE faces SET arc_embedding = ? WHERE id = ?')
  transaction(db, () => {
    for (const r of results) {
      if (r.ok) { for (const f of r.faces ?? []) set.run(Buffer.from(f.arc, 'base64'), f.id); ok++ }
      else { failed++; if (!r.missing) for (const id of asked.get(r.id) ?? []) set.run(Buffer.alloc(0), id) }
    }
  })
  return { ok, failed }
}

/**
 * Adds loose faces (not in any cluster) to the people the user named, by ArcFace match (attachToPeople). Re-derived
 * from scratch each time: after clustering, after reference labels and after the user names someone. Returns faces added.
 */
export function attachToNamedPeople(db: Db, projectId: number): number {
  return transaction(db, () => {
    db.prepare('UPDATE faces SET cluster_id = NULL, attached = 0 WHERE project_id = ? AND attached = 1').run(projectId)
    const named = db.prepare(`SELECT c.id, c.label, f.arc_embedding e FROM person_clusters c JOIN faces f ON f.cluster_id = c.id
      WHERE c.project_id = ? AND c.label IS NOT NULL AND length(f.arc_embedding) > 0`).all(projectId) as { id: number; label: string; e: Uint8Array }[]
    const people = new Map<number, { clusterId: number; label: string; faceCount: number; embs: Float32Array[] }>()
    for (const r of named) { const p = people.get(r.id) ?? people.set(r.id, { clusterId: r.id, label: r.label, faceCount: 0, embs: [] }).get(r.id)!; p.embs.push(f32(r.e)); p.faceCount++ }
    let added = 0
    if (people.size) {
      const loose = (db.prepare(`SELECT id, image_id imageId, size_px sizePx, arc_embedding e FROM faces
        WHERE project_id = ? AND cluster_id IS NULL AND size_px >= ? AND length(arc_embedding) > 0`).all(projectId, ATTACH_MIN_PX) as { id: number; imageId: number; sizePx: number; e: Uint8Array }[])
        .map((f) => ({ id: f.id, imageId: f.imageId, sizePx: f.sizePx, emb: f32(f.e) }))
      const present = new Map<number, Set<number>>()
      for (const r of db.prepare('SELECT image_id i, cluster_id c FROM faces WHERE project_id = ? AND cluster_id IS NOT NULL').all(projectId) as { i: number; c: number }[])
        (present.get(r.i) ?? present.set(r.i, new Set()).get(r.i)!).add(r.c)
      const set = db.prepare('UPDATE faces SET cluster_id = ?, attached = 1 WHERE id = ?')
      for (const [faceId, cid] of attachToPeople([...people.values()], loose, present)) { set.run(cid, faceId); added++ }
    }
    db.prepare('UPDATE person_clusters SET face_count = (SELECT COUNT(*) FROM faces f WHERE f.cluster_id = person_clusters.id) WHERE project_id = ?').run(projectId)
    return added
  })
}

export function facesForImages(db: Db, imageIds: number[]): Record<number, FaceBox[]> {
  const out: Record<number, FaceBox[]> = {}
  if (imageIds.length === 0) return out
  const rows = db.prepare(`SELECT f.id, f.image_id imageId, f.x, f.y, f.w, f.h, f.confidence, f.size_px sizePx, f.cluster_id clusterId, c.label,
      f.eyes_found eyesFound, f.blink_left blinkLeft, f.blink_right blinkRight, f.eye_px eyePx, f.smile, f.q_sharpness sharpness, f.q_clipped clipped
    FROM faces f LEFT JOIN person_clusters c ON c.id = f.cluster_id WHERE f.image_id IN (${imageIds.map(() => '?').join(',')}) ORDER BY f.image_id, f.x`)
    .all(...imageIds) as unknown as (FaceBox & Omit<QFace, 'eyesFound'> & { imageId: number; eyesFound: number | null })[]
  const byImage: Record<number, typeof rows> = {}
  for (const r of rows) (byImage[r.imageId] ??= []).push(r)
  for (const [id, fs] of Object.entries(byImage)) {
    // Face states use the same rules as the quality score (main subject, eyes, turned away, covered, smiling).
    const states = faceStates(fs.map((f) => ({ ...f, eyesFound: !!f.eyesFound, detScore: f.confidence })))
    out[Number(id)] = fs.map((f, i) => ({ id: f.id, x: f.x, y: f.y, w: f.w, h: f.h, confidence: f.confidence, sizePx: f.sizePx, clusterId: f.clusterId, label: f.label, state: states[i] }))
  }
  return out
}

/** Chooses a picture for people who have none (after migration 013). Cheap when there is nothing to do. */
function fillCovers(db: Db, projectId: number) {
  const missing = db.prepare('SELECT id FROM person_clusters WHERE project_id = ? AND cover_face_id IS NULL').all(projectId) as { id: number }[]
  if (!missing.length) return
  const get = db.prepare('SELECT id, size_px, confidence, yaw, eyes_found, q_sharpness FROM faces WHERE cluster_id = ?')
  const set = db.prepare('UPDATE person_clusters SET cover_face_id = ? WHERE id = ?')
  transaction(db, () => {
    for (const { id } of missing) {
      const fs = get.all(id) as unknown as (CoverCandidate & { id: number })[]
      if (fs.length) set.run(fs[coverFace(fs, fs.map((_, i) => i))].id, id)
    }
  })
}

export function listPeople(db: Db, projectId: number) {
  fillCovers(db, projectId)
  return db.prepare(`SELECT c.id, c.label, c.label_source labelSource, c.face_count faceCount, f.image_id coverImageId, f.id coverFaceId, i.filename coverFileName,
      f.x, f.y, f.w, f.h, EXISTS (SELECT 1 FROM faces WHERE cluster_id = c.id AND ${CLEAR_SQL}) clear,
      (SELECT COUNT(DISTINCT image_id) FROM faces WHERE cluster_id = c.id) photoCount
    FROM person_clusters c LEFT JOIN faces f ON f.id = c.cover_face_id LEFT JOIN images i ON i.id = f.image_id
    WHERE c.project_id = ? ORDER BY c.face_count DESC, c.id`).all(projectId).map((r) => ({ ...r, clear: !!r.clear })) as unknown as PersonCluster[]
}

/** The clearest faces of one person: largest first, one per photo, for the "who is this?" view. */
export function facesOfPerson(db: Db, clusterId: number, limit: number): PersonFace[] {
  return db.prepare(`SELECT f.id, f.image_id imageId, i.filename fileName, f.x, f.y, f.w, f.h FROM faces f JOIN images i ON i.id = f.image_id
    WHERE f.cluster_id = ? AND f.id = (SELECT g.id FROM faces g WHERE g.image_id = f.image_id AND g.cluster_id = f.cluster_id ORDER BY g.size_px DESC LIMIT 1)
    ORDER BY f.size_px DESC, f.id LIMIT ?`).all(clusterId, limit) as unknown as PersonFace[]
}

export function setPersonLabel(db: Db, clusterId: number, label: PersonLabel | null) {
  // 'user' even when cleared: the user's "nobody" is not overridden by a reference match.
  db.prepare("UPDATE person_clusters SET label = ?, label_source = 'user' WHERE id = ?").run(label, clusterId)
  const p = db.prepare('SELECT project_id p FROM person_clusters WHERE id = ?').get(clusterId) as { p: number } | undefined
  if (p) attachToNamedPeople(db, p.p)
}

export function faceStats(db: Db, projectId: number) {
  const r = db.prepare(`SELECT SUM(face_status = 'done') analysed, SUM(face_status = 'pending' AND meta_status = 'done') pending, SUM(face_status = 'failed') failed,
      COALESCE(SUM(face_count), 0) faces FROM images WHERE project_id = ?`).get(projectId) as { analysed: number | null; pending: number | null; failed: number | null; faces: number }
  const people = (db.prepare('SELECT COUNT(*) n FROM person_clusters WHERE project_id = ?').get(projectId) as { n: number }).n
  return { analysed: r.analysed ?? 0, pending: r.pending ?? 0, failed: r.failed ?? 0, faces: r.faces, people }
}

/** Deletes all face boxes, face embeddings, image embeddings, person clusters and reference faces (one project, or every project). */
export function clearFacialData(db: Db, projectId?: number): number {
  return transaction(db, () => {
    const where = projectId == null ? '' : ' WHERE project_id = ?'
    const args = projectId == null ? [] : [projectId]
    const n = (db.prepare(`SELECT COUNT(*) n FROM faces${where}`).get(...args) as { n: number }).n
    db.prepare(`DELETE FROM faces${where}`).run(...args)
    db.prepare(`DELETE FROM person_clusters${where}`).run(...args)
    db.prepare(`DELETE FROM reference_faces${where}`).run(...args) // reference embeddings are facial data too
    db.prepare(`UPDATE images SET face_status = 'pending', face_count = NULL, image_embedding = NULL${where}`).run(...args)
    return n
  })
}
