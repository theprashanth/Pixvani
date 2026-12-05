import type { Db } from '../connection'
import { transaction } from '../connection'
import { cameraKey, filePrefix, shiftTime } from '../../shared/cameras'
import type { CameraClock } from '../../shared/types'

type Row = { id: number; filename: string; make: string | null; model: string | null; serial: string | null; cameraTime: string | null }
const rows = (db: Db, projectId: number) => db.prepare(`SELECT id, filename, camera_make make, camera_model model, body_serial serial, camera_time cameraTime
  FROM images WHERE project_id = ? AND meta_status = 'done'`).all(projectId) as unknown as Row[]
const offsets = (db: Db, projectId: number) => new Map((db.prepare('SELECT camera_key k, offset_s s FROM camera_clocks WHERE project_id = ?').all(projectId) as { k: string; s: number }[]).map((r) => [r.k, r.s]))

/** The project's cameras: photos, first and last corrected capture time, and clock offset. Most photos first. */
export function listCameras(db: Db, projectId: number): CameraClock[] {
  const off = offsets(db, projectId)
  const by = new Map<string, CameraClock>()
  for (const r of rows(db, projectId)) {
    const key = cameraKey(r.make, r.model, r.serial, r.filename)
    const c = by.get(key) ?? { key, make: r.make, model: r.model, serial: r.serial, prefix: r.serial ? null : filePrefix(r.filename) || null, photos: 0, first: null, last: null, offsetS: off.get(key) ?? 0 }
    c.photos++
    const t = shiftTime(r.cameraTime, c.offsetS)
    if (t && (!c.first || t < c.first)) c.first = t
    if (t && (!c.last || t > c.last)) c.last = t
    by.set(key, c)
  }
  return [...by.values()].sort((a, b) => b.photos - a.photos || a.key.localeCompare(b.key))
}

/** Writes every photo's corrected capture time (camera time + its camera's offset). */
export function applyClocks(db: Db, projectId: number): number {
  const off = offsets(db, projectId)
  const set = db.prepare('UPDATE images SET capture_time = ? WHERE id = ?')
  let n = 0
  transaction(db, () => {
    for (const r of rows(db, projectId)) { set.run(shiftTime(r.cameraTime, off.get(cameraKey(r.make, r.model, r.serial, r.filename)) ?? 0), r.id); n++ }
  })
  return n
}

/** Sets one camera's clock offset (seconds; 0 = its clock was right) and updates the photos' capture times. */
export function setCameraOffset(db: Db, projectId: number, key: string, offsetS: number) {
  db.prepare(`INSERT INTO camera_clocks (project_id, camera_key, offset_s) VALUES (?, ?, ?)
    ON CONFLICT(project_id, camera_key) DO UPDATE SET offset_s = excluded.offset_s`).run(projectId, key, Math.round(offsetS))
  applyClocks(db, projectId)
}

/** True when any camera of the project has an offset (metadata extraction then re-applies the clocks). */
export const hasClocks = (db: Db, projectId: number) => !!db.prepare('SELECT 1 FROM camera_clocks WHERE project_id = ? AND offset_s != 0 LIMIT 1').get(projectId)
