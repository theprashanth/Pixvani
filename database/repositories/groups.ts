import { selectGroup } from '../../apps/desktop/electron/analysis/selection'
import { loadOverrides, projectMode, setOverrides } from './selection'
import { scoreGroup, type QFace, type QPhoto } from '../../apps/desktop/electron/analysis/quality'
import { getPreferences } from './preferences'
import type { DuplicateGroup, GroupKind } from '../../shared/types'
import type { DupGroup, DupItem } from '../../apps/desktop/electron/analysis/duplicates'
import { transaction, type Db } from '../connection'
import { f32 } from './faces'
import { eyeRatio, type FaceVec } from '../../apps/desktop/electron/analysis/faces'

/** Images that are ready for grouping: thumbnails + fingerprints done, not missing. RAW files with a JPEG companion travel with that JPEG. */
export function loadDupItems(db: Db, projectId: number): DupItem[] {
  const rows = db.prepare(`
    SELECT i.id, i.sha256, i.phash, i.dhash, i.pixel_sig, i.capture_time, i.rel_path, i.width, i.height, i.size_bytes, i.face_status, i.image_embedding
    FROM images i
    WHERE i.project_id = ? AND i.hash_status = 'done' AND i.meta_status = 'done'
      AND NOT (i.is_raw = 1 AND EXISTS (SELECT 1 FROM images j WHERE j.project_id = i.project_id AND j.companion_key = i.companion_key AND j.is_raw = 0 AND j.meta_status != 'missing'))
      AND i.id NOT IN (SELECT m.image_id FROM similarity_group_members m JOIN similarity_groups g ON g.id = m.group_id WHERE g.project_id = ? AND g.manual = 1)`)
    .all(projectId, projectId) as { id: number; sha256: string | null; phash: string; dhash: string; pixel_sig: Uint8Array | null; capture_time: string | null; rel_path: string; width: number | null; height: number | null; size_bytes: number; face_status: string; image_embedding: Uint8Array | null }[]
  // Phase 4 face data (only for analysed photos; others fall back to hash-only grouping)
  const faceRows = db.prepare('SELECT f.image_id, f.x, f.y, f.w, f.h, f.size_px, f.confidence, f.yaw, f.roll, f.landmarks_json, f.embedding, i.width, i.height FROM faces f JOIN images i ON i.id = f.image_id WHERE f.project_id = ?').all(projectId) as { image_id: number; x: number; y: number; w: number; h: number; size_px: number; confidence: number; yaw: number | null; roll: number | null; landmarks_json: string; embedding: Uint8Array; width: number | null; height: number | null }[]
  const facesBy = new Map<number, FaceVec[]>()
  for (const f of faceRows) (facesBy.get(f.image_id) ?? facesBy.set(f.image_id, []).get(f.image_id)!).push({ emb: f32(f.embedding), x: f.x, y: f.y, w: f.w, h: f.h, sizePx: f.size_px, score: f.confidence, yaw: f.yaw ?? 0, roll: f.roll ?? 0, eyeRatio: eyeRatio(JSON.parse(f.landmarks_json), f.w, f.width && f.height ? f.width / f.height : 1) })
  return rows.map((r) => ({
    id: r.id, sha256: r.sha256, phash: BigInt('0x' + r.phash), dhash: BigInt('0x' + r.dhash), sig: r.pixel_sig ? new Uint8Array(r.pixel_sig) : null,
    captureMs: r.capture_time ? Date.parse(r.capture_time + 'Z') : null, orderKey: r.rel_path, pixels: (r.width ?? 0) * (r.height ?? 0), sizeBytes: r.size_bytes,
    faces: r.face_status === 'done' ? (facesBy.get(r.id) ?? []) : null, embedding: r.face_status === 'done' && r.image_embedding ? f32(r.image_embedding) : null
  }))
}

/** Replaces automatic groups; groups the user edited (manual = 1) are kept untouched. */
export function replaceAutoGroups(db: Db, projectId: number, groups: DupGroup[]): void {
  transaction(db, () => {
    db.prepare('DELETE FROM similarity_groups WHERE project_id = ? AND manual = 0').run(projectId)
    const g = db.prepare(`INSERT INTO similarity_groups (project_id, kind, representative_image_id, confidence, confidence_label, needs_review, metrics_json) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    const m = db.prepare('INSERT INTO similarity_group_members (group_id, image_id, phash_distance, exact_of_image_id) VALUES (?, ?, ?, ?)')
    for (const grp of groups) {
      const gid = Number(g.run(projectId, grp.kind, grp.representativeId, grp.confidence, grp.label, grp.needsReview ? 1 : 0, JSON.stringify(grp.metrics)).lastInsertRowid)
      for (const mem of grp.members) m.run(gid, mem.id, mem.phashDistance, mem.exactOf)
    }
  })
}

interface GroupRow { id: number; kind: string; representative_image_id: number | null; confidence: number; confidence_label: string; needs_review: number; manual: number; dismissed: number; metrics_json: string | null }

export function listGroups(db: Db, projectId: number, opts: { kind?: GroupKind | 'review'; includeDismissed?: boolean; offset: number; limit: number }): DuplicateGroup[] {
  const where: string[] = ['g.project_id = ?']
  const args: (string | number)[] = [projectId]
  if (!opts.includeDismissed) where.push('g.dismissed = 0')
  if (opts.kind === 'review') where.push('g.needs_review = 1 AND g.manual = 0')
  else if (opts.kind) { where.push('g.kind = ?'); args.push(opts.kind) }
  const rows = db.prepare(`SELECT g.* FROM similarity_groups g WHERE ${where.join(' AND ')}
    ORDER BY g.needs_review DESC, (SELECT MIN(COALESCE(i.capture_time, i.rel_path)) FROM similarity_group_members m JOIN images i ON i.id = m.image_id WHERE m.group_id = g.id), g.id
    LIMIT ? OFFSET ?`).all(...args, opts.limit, opts.offset) as unknown as GroupRow[]
  return rows.map((r) => hydrateGroup(db, r))
}

/** Measured quality inputs for a set of photos (Phase 5). */
export function loadQualityPhotos(db: Db, imageIds: number[]): QPhoto[] {
  const json = JSON.stringify(imageIds)
  const ms = new Map((db.prepare(`SELECT image_id id, sharpness, brightness, clipped_highlights clippedHighlights, crushed_shadows crushedShadows, noise FROM image_quality WHERE image_id IN (SELECT value FROM json_each(?))`).all(json) as unknown as (NonNullable<QPhoto['m']> & { id: number })[]).map((r) => [r.id, r]))
  // Faces added to a person by matching (attached) keep no label here: on the user's own choices they did not change how
  // well the score ranks shots (2026-12-06, 0.868 either way), so they do not move automatic picks. They only tell who is in the photo.
  const fs = db.prepare(`SELECT f.image_id id, f.w, f.h, f.size_px sizePx, CASE WHEN f.attached = 1 THEN NULL ELSE c.label END label, f.eyes_found eyesFound, f.blink_left blinkLeft, f.blink_right blinkRight, f.eye_px eyePx, f.smile, f.look_down lookDown, f.confidence detScore, f.q_sharpness sharpness, f.q_clipped clipped
    FROM faces f LEFT JOIN person_clusters c ON c.id = f.cluster_id WHERE f.image_id IN (SELECT value FROM json_each(?))`).all(json) as unknown as (QFace & { id: number })[]
  return imageIds.map((id) => ({ imageId: id, m: ms.get(id) ?? null, faces: fs.filter((f) => f.id === id).map((f) => ({ ...f, eyesFound: !!f.eyesFound })) }))
}

function hydrateGroup(db: Db, r: GroupRow): DuplicateGroup {
  const members = db.prepare(`SELECT i.id imageId, i.filename, i.rel_path relPath, i.size_bytes sizeBytes, i.width, i.height, i.capture_time captureTime,
      i.thumb_path IS NOT NULL hasThumb, i.face_count faceCount, i.phash, m.phash_distance phashDistance, m.exact_of_image_id exactOf,
      COALESCE(k.rating, 0) rating, k.color
    FROM similarity_group_members m JOIN images i ON i.id = m.image_id LEFT JOIN photo_marks k ON k.image_id = i.id WHERE m.group_id = ?
    ORDER BY i.capture_time IS NULL, i.capture_time, i.rel_path`).all(r.id) as unknown as DuplicateGroup['members']
  const scores = r.kind === 'similar' ? scoreGroup(loadQualityPhotos(db, members.map((m) => m.imageId)), getPreferences(db).qualityWeights) : new Map()
  const pr = r as GroupRow & { project_id?: number }
  const base = {
    id: r.id, kind: r.kind as GroupKind, representativeId: r.representative_image_id, confidence: r.confidence,
    confidenceLabel: r.confidence_label as DuplicateGroup['confidenceLabel'], needsReview: !!r.needs_review, manual: !!r.manual, dismissed: !!r.dismissed,
    metrics: r.metrics_json ? JSON.parse(r.metrics_json) : {},
    members: members.map((m) => ({ ...m, hasThumb: !!m.hasThumb, quality: scores.get(m.imageId) ?? null }))
  }
  if (pr.project_id == null) return base
  const sel = selectGroup(base, projectMode(db, pr.project_id), loadOverrides(db, pr.project_id))
  return { ...base, members: base.members.map((m) => ({ ...m, selection: sel.get(m.imageId) ?? null })) }
}

export function getGroup(db: Db, id: number): (DuplicateGroup & { projectId: number }) | null {
  const r = db.prepare('SELECT * FROM similarity_groups WHERE id = ?').get(id) as unknown as (GroupRow & { project_id: number }) | undefined
  return r ? { ...hydrateGroup(db, r), projectId: r.project_id } : null
}

export function groupCounts(db: Db, projectId: number) {
  const rows = db.prepare(`SELECT g.kind, COUNT(DISTINCT g.id) groups, COUNT(m.image_id) photos, SUM(g.needs_review AND NOT g.manual) / 1 review
    FROM similarity_groups g JOIN similarity_group_members m ON m.group_id = g.id WHERE g.project_id = ? AND g.dismissed = 0 GROUP BY g.kind`).all(projectId) as { kind: string; groups: number; photos: number }[]
  const review = (db.prepare('SELECT COUNT(*) n FROM similarity_groups WHERE project_id = ? AND dismissed = 0 AND needs_review = 1 AND manual = 0').get(projectId) as { n: number }).n
  const out = { exact: { groups: 0, photos: 0 }, identical: { groups: 0, photos: 0 }, similar: { groups: 0, photos: 0 }, needsReview: review }
  for (const r of rows) out[r.kind as GroupKind] = { groups: r.groups, photos: r.photos }
  return out
}

/** Locks a group as user-edited so re-analysis will never overwrite it. */
function lock(db: Db, id: number) {
  db.prepare("UPDATE similarity_groups SET manual = 1, needs_review = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(id)
}

export function setRepresentative(db: Db, groupId: number, imageId: number) {
  const ok = db.prepare('SELECT 1 FROM similarity_group_members WHERE group_id = ? AND image_id = ?').get(groupId, imageId)
  if (!ok) throw new Error('That photo is not in this group.')
  transaction(db, () => { db.prepare('UPDATE similarity_groups SET representative_image_id = ? WHERE id = ?').run(imageId, groupId); lock(db, groupId) })
}

/**
 * "Looks right": the group and every shot's keep / leave out, as shown, are confirmed. The shown decisions are saved as
 * the user's own first: an uncertain group keeps every shot automatically, and once confirmed it is no longer uncertain,
 * so without this the shots the user saw as kept (after leaving others out) would go back to the automatic pick.
 */
export function confirmGroup(db: Db, groupId: number) {
  transaction(db, () => {
    const g = getGroup(db, groupId)
    if (!g) throw new Error('Group not found')
    setOverrides(db, g.members.filter((m) => m.selection?.auto && (m.selection.decision === 'keep' || m.selection.decision === 'reject'))
      .map((m) => ({ imageId: m.imageId, decision: m.selection!.decision as 'keep' | 'reject' })))
    lock(db, groupId)
  })
}

export function dismissGroup(db: Db, groupId: number, dismissed: boolean) {
  transaction(db, () => { db.prepare('UPDATE similarity_groups SET dismissed = ? WHERE id = ?').run(dismissed ? 1 : 0, groupId); lock(db, groupId) })
}

/** Moves a photo out of its group into its own (locked, so it stays unique). The group is dissolved when one photo remains. */
export function removeFromGroup(db: Db, groupId: number, imageId: number) {
  transaction(db, () => {
    const g = getGroup(db, groupId)
    if (!g) throw new Error('Group not found')
    if (!g.members.some((m) => m.imageId === imageId)) throw new Error('That photo is not in this group.')
    db.prepare('DELETE FROM similarity_group_members WHERE group_id = ? AND image_id = ?').run(groupId, imageId)
    db.prepare('UPDATE similarity_group_members SET exact_of_image_id = NULL WHERE group_id = ? AND exact_of_image_id = ?').run(groupId, imageId)
    // The removed photo becomes a locked single-member "dismissed" group so automatic re-analysis keeps it separate.
    const sid = Number(db.prepare(`INSERT INTO similarity_groups (project_id, kind, representative_image_id, confidence, confidence_label, manual, dismissed) VALUES (?, ?, ?, 1, 'high', 1, 1)`)
      .run(g.projectId, g.kind, imageId).lastInsertRowid)
    db.prepare('INSERT INTO similarity_group_members (group_id, image_id) VALUES (?, ?)').run(sid, imageId)
    const left = g.members.filter((m) => m.imageId !== imageId)
    if (g.representativeId === imageId) db.prepare('UPDATE similarity_groups SET representative_image_id = ? WHERE id = ?').run(left[0]?.imageId ?? null, groupId)
    if (left.length < 2) db.prepare('UPDATE similarity_groups SET dismissed = 1 WHERE id = ?').run(groupId)
    lock(db, groupId)
  })
}

/** Unlocks a group so the next analysis may regroup it (explicit user reset). */
export function resetGroup(db: Db, groupId: number) {
  db.prepare('DELETE FROM similarity_groups WHERE id = ?').run(groupId)
}

/** Unique photos = analysed, groupable photos not in any active (non-dismissed, ≥2 member) group. */
export function uniqueCount(db: Db, projectId: number): number {
  return (db.prepare(`SELECT COUNT(*) n FROM images i WHERE i.project_id = ? AND i.hash_status = 'done' AND i.meta_status = 'done'
    AND i.id NOT IN (SELECT m.image_id FROM similarity_group_members m JOIN similarity_groups g ON g.id = m.group_id WHERE g.project_id = ? AND g.dismissed = 0)`).get(projectId, projectId) as { n: number }).n
}

/** Merges several groups into the first. The result is a locked, user-made similar group. */
export function mergeGroups(db: Db, groupIds: number[]): number {
  const ids = [...new Set(groupIds)]
  if (ids.length < 2) throw new Error('Choose at least two groups to merge.')
  return transaction(db, () => {
    const gs = ids.map((id) => getGroup(db, id))
    if (gs.some((g) => !g)) throw new Error('Group not found')
    if (new Set(gs.map((g) => g!.projectId)).size > 1) throw new Error('Groups belong to different projects.')
    const [target, ...rest] = gs as (DuplicateGroup & { projectId: number })[]
    for (const g of rest) {
      db.prepare('UPDATE similarity_group_members SET group_id = ? WHERE group_id = ?').run(target.id, g.id)
      db.prepare('DELETE FROM similarity_groups WHERE id = ?').run(g.id)
    }
    db.prepare("UPDATE similarity_groups SET kind = CASE WHEN kind = 'similar' THEN kind ELSE ? END, dismissed = 0 WHERE id = ?").run(rest.some((g) => g.kind !== target.kind) ? 'similar' : target.kind, target.id)
    lock(db, target.id)
    return target.id
  })
}

/** Moves photos out of a group into a new locked group of their own. Returns the new group's id. */
export function splitGroup(db: Db, groupId: number, imageIds: number[]): number {
  return transaction(db, () => {
    const g = getGroup(db, groupId)
    if (!g) throw new Error('Group not found')
    const move = [...new Set(imageIds)]
    if (move.length === 0 || move.length >= g.members.length) throw new Error('Choose some, but not all, photos to split off.')
    if (!move.every((id) => g.members.some((m) => m.imageId === id))) throw new Error('That photo is not in this group.')
    const nid = Number(db.prepare(`INSERT INTO similarity_groups (project_id, kind, representative_image_id, confidence, confidence_label, manual, dismissed) VALUES (?, 'similar', ?, 1, 'high', 1, ?)`)
      .run(g.projectId, move[0], move.length < 2 ? 1 : 0).lastInsertRowid)
    for (const id of move) {
      db.prepare('UPDATE similarity_group_members SET group_id = ?, exact_of_image_id = NULL WHERE group_id = ? AND image_id = ?').run(nid, groupId, id)
      db.prepare('UPDATE similarity_group_members SET exact_of_image_id = NULL WHERE group_id = ? AND exact_of_image_id = ?').run(groupId, id)
    }
    const left = g.members.filter((m) => !move.includes(m.imageId))
    if (g.representativeId != null && move.includes(g.representativeId)) db.prepare('UPDATE similarity_groups SET representative_image_id = ? WHERE id = ?').run(left[0].imageId, groupId)
    if (left.length < 2) db.prepare('UPDATE similarity_groups SET dismissed = 1 WHERE id = ?').run(groupId)
    lock(db, groupId)
    return nid
  })
}
