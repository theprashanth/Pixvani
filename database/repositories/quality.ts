import { transaction, type Db } from '../connection'

export interface FaceQualityResult { id: number; sharpness?: number; brightness?: number; clipped?: number; eyes_found: boolean; blink_left?: number; blink_right?: number; look_down?: number; smile?: number; eye_px?: number }
export interface QualityResult {
  id: number; ok: boolean; error?: string; missing?: boolean; models_missing?: boolean
  sharpness?: number; sharpness_global?: number; brightness?: number; clipped_highlights?: number; crushed_shadows?: number; noise?: number
  faces?: FaceQualityResult[]
}

/** Photos still to measure, with their stored face boxes (detection is not repeated). */
export function qualityBatch(db: Db, projectId: number, afterId: number, limit: number): { id: number; path: string; faces: { id: number; bbox: number[] }[] }[] {
  const rows = db.prepare(`SELECT id, abs_path FROM images WHERE project_id = ? AND meta_status = 'done' AND face_status IN ('done', 'failed') AND quality_status = 'pending' AND id > ? ORDER BY id LIMIT ?`)
    .all(projectId, afterId, limit) as { id: number; abs_path: string }[]
  const faces = db.prepare('SELECT id, x, y, w, h FROM faces WHERE image_id = ? ORDER BY id')
  return rows.map((r) => ({ id: r.id, path: r.abs_path, faces: (faces.all(r.id) as { id: number; x: number; y: number; w: number; h: number }[]).map((f) => ({ id: f.id, bbox: [f.x, f.y, f.w, f.h] })) }))
}

export function saveQualityResults(db: Db, projectId: number, results: QualityResult[]): { ok: number; failed: number } {
  let ok = 0, failed = 0
  const up = db.prepare(`INSERT OR REPLACE INTO image_quality (image_id, project_id, sharpness, sharpness_global, brightness, clipped_highlights, crushed_shadows, noise) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
  const face = db.prepare('UPDATE faces SET q_sharpness = ?, q_brightness = ?, q_clipped = ?, eyes_found = ?, blink_left = ?, blink_right = ?, look_down = ?, smile = ?, eye_px = ? WHERE id = ? AND project_id = ?')
  const status = db.prepare('UPDATE images SET quality_status = ? WHERE id = ? AND project_id = ?')
  transaction(db, () => {
    for (const r of results) {
      if (!r.ok) { status.run('failed', r.id, projectId); failed++; continue }
      up.run(r.id, projectId, r.sharpness!, r.sharpness_global!, r.brightness!, r.clipped_highlights!, r.crushed_shadows!, r.noise!)
      for (const f of r.faces ?? []) face.run(f.sharpness ?? null, f.brightness ?? null, f.clipped ?? null, f.eyes_found ? 1 : 0, f.blink_left ?? null, f.blink_right ?? null, f.look_down ?? null, f.smile ?? null, f.eye_px ?? null, f.id, projectId)
      status.run('done', r.id, projectId)
      ok++
    }
  })
  return { ok, failed }
}
