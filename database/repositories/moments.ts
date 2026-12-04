import type { Moment, MomentPhoto } from '../../shared/types'
import type { MomentItem } from '../../apps/desktop/electron/analysis/moments'
import { transaction, type Db } from '../connection'
import { f32 } from './faces'

/** Photos that take part in moments: analysed, readable, and not a RAW file whose JPEG twin is present. */
export function loadMomentItems(db: Db, projectId: number): MomentItem[] {
  const rows = db.prepare(`SELECT i.id, i.capture_time, i.image_embedding, i.phash FROM images i
    WHERE i.project_id = ? AND i.meta_status = 'done' AND i.hash_status = 'done' AND i.capture_time IS NOT NULL
      AND NOT (i.is_raw = 1 AND EXISTS (SELECT 1 FROM images j WHERE j.project_id = i.project_id AND j.companion_key = i.companion_key AND j.is_raw = 0 AND j.meta_status != 'missing'))`)
    .all(projectId) as { id: number; capture_time: string; image_embedding: Uint8Array | null; phash: string }[]
  return rows.map((r) => ({ id: r.id, captureMs: Date.parse(r.capture_time + 'Z'), embedding: r.image_embedding ? f32(r.image_embedding) : null, phash: BigInt('0x' + r.phash) }))
}

export function replaceMoments(db: Db, projectId: number, moments: number[][]): number {
  return transaction(db, () => {
    db.prepare('UPDATE images SET moment_id = NULL WHERE project_id = ?').run(projectId)
    db.prepare('DELETE FROM moments WHERE project_id = ?').run(projectId)
    const ins = db.prepare(`INSERT INTO moments (project_id, start_time, end_time, photo_count)
      SELECT ?, MIN(capture_time), MAX(capture_time), COUNT(*) FROM images WHERE id IN (SELECT value FROM json_each(?))`)
    const set = db.prepare('UPDATE images SET moment_id = ? WHERE id IN (SELECT value FROM json_each(?))')
    for (const ids of moments) {
      const json = JSON.stringify(ids)
      const mid = Number(ins.run(projectId, json).lastInsertRowid)
      set.run(mid, json)
    }
    return moments.length
  })
}

export function momentCount(db: Db, projectId: number): number {
  return (db.prepare('SELECT COUNT(*) n FROM moments WHERE project_id = ?').get(projectId) as { n: number }).n
}

/** Moments in time order, each with its photos and the active shot group each photo belongs to. */
export function listMoments(db: Db, projectId: number, opts: { offset: number; limit: number }): Moment[] {
  const ms = db.prepare('SELECT id, start_time startTime, end_time endTime, photo_count photoCount FROM moments WHERE project_id = ? ORDER BY start_time, id LIMIT ? OFFSET ?')
    .all(projectId, opts.limit, opts.offset) as { id: number; startTime: string; endTime: string; photoCount: number }[]
  const photosOf = db.prepare(`SELECT i.id imageId, i.filename, i.capture_time captureTime, i.thumb_path IS NOT NULL hasThumb, i.face_count faceCount,
      g.id groupId, (g.representative_image_id = i.id) isGroupPick
    FROM images i
    LEFT JOIN similarity_group_members m ON m.image_id = i.id
    LEFT JOIN similarity_groups g ON g.id = m.group_id AND g.dismissed = 0
    WHERE i.moment_id = ? ORDER BY i.capture_time, i.filename`)
  return ms.map((m) => {
    const photos = (photosOf.all(m.id) as unknown as MomentPhoto[]).map((p) => ({ ...p, hasThumb: !!p.hasThumb, isGroupPick: !!p.isGroupPick, groupId: p.groupId ?? null }))
    return { ...m, groupCount: new Set(photos.map((p) => p.groupId).filter((g) => g != null)).size, photos }
  })
}
