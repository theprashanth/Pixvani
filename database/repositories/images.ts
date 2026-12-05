import path from 'node:path'
import { SUPPORTED_EXTENSIONS } from '../../shared/constants'
import type { ImageSummary, ProjectScanSummary } from '../../shared/types'
import { applyClocks, hasClocks } from './cameras'
import { transaction, type Db } from '../connection'

const RAW = new Set<string>(SUPPORTED_EXTENSIONS.raw)

export interface DiscoveredFile { sourceId: number; absPath: string; relPath: string; sizeBytes: number; mtimeMs: number }

export function companionKey(absPath: string): string {
  const ext = path.extname(absPath)
  return absPath.slice(0, absPath.length - ext.length).toLowerCase()
}

/**
 * Upserts discovered files. A file whose size or mtime changed since the last scan is reset to
 * 'pending' so its metadata/thumbnail are regenerated. Returns the number of new rows.
 */
export function upsertDiscovered(db: Db, projectId: number, run: number, files: DiscoveredFile[]): number {
  if (files.length === 0) return 0
  const stmt = db.prepare(`INSERT INTO images (project_id, source_id, abs_path, rel_path, filename, ext, size_bytes, mtime_ms, is_raw, companion_key, seen_run)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(project_id, abs_path) DO UPDATE SET
      seen_run = excluded.seen_run,
      hash_status = CASE WHEN images.size_bytes != excluded.size_bytes OR images.mtime_ms != excluded.mtime_ms THEN 'pending' ELSE images.hash_status END,
      quality_status = CASE WHEN images.size_bytes != excluded.size_bytes OR images.mtime_ms != excluded.mtime_ms THEN 'pending' ELSE images.quality_status END,
      face_status = CASE WHEN images.size_bytes != excluded.size_bytes OR images.mtime_ms != excluded.mtime_ms THEN 'pending' ELSE images.face_status END,
      sha256 = CASE WHEN images.size_bytes != excluded.size_bytes OR images.mtime_ms != excluded.mtime_ms THEN NULL ELSE images.sha256 END,
      meta_status = CASE
        WHEN images.size_bytes != excluded.size_bytes OR images.mtime_ms != excluded.mtime_ms OR images.meta_status = 'missing' THEN 'pending'
        ELSE images.meta_status END,
      size_bytes = excluded.size_bytes,
      mtime_ms = excluded.mtime_ms`)
  const before = (db.prepare('SELECT COUNT(*) n FROM images WHERE project_id = ?').get(projectId) as { n: number }).n
  transaction(db, () => {
    for (const f of files) {
      const ext = path.extname(f.absPath).toLowerCase()
      stmt.run(projectId, f.sourceId, f.absPath, f.relPath, path.basename(f.absPath), ext.slice(1), f.sizeBytes, Math.floor(f.mtimeMs),
        RAW.has(ext) ? 1 : 0, companionKey(f.absPath), run)
    }
  })
  const after = (db.prepare('SELECT COUNT(*) n FROM images WHERE project_id = ?').get(projectId) as { n: number }).n
  return after - before
}

/** Files not seen in the latest complete discovery run are marked missing (never deleted from the record). */
export function markUnseenMissing(db: Db, projectId: number, run: number, sourceIds: number[]): number {
  if (sourceIds.length === 0) return 0
  return Number(db.prepare(`UPDATE images SET meta_status = 'missing', meta_error = 'Not found in latest scan'
    WHERE project_id = ? AND seen_run != ? AND meta_status != 'missing' AND source_id IN (${sourceIds.map(() => '?').join(',')})`)
    .run(projectId, run, ...sourceIds).changes)
}

export function pendingMetadata(db: Db, projectId: number, limit: number, afterId = 0): { id: number; absPath: string }[] {
  return db.prepare(`SELECT id, abs_path absPath FROM images WHERE project_id = ? AND meta_status = 'pending' AND id > ? ORDER BY id LIMIT ?`)
    .all(projectId, afterId, limit) as unknown as { id: number; absPath: string }[]
}

export interface MetadataResult {
  id: number; ok: boolean; error?: string; unsupported?: boolean; missing?: boolean
  size_bytes?: number; mtime_ms?: number; width?: number; height?: number; orientation?: number | null
  capture_time?: string | null; camera_make?: string | null; camera_model?: string | null; body_serial?: string | null; thumb_w?: number; thumb_h?: number
}

export function applyMetadata(db: Db, results: MetadataResult[], thumbPathFor: (id: number) => string): void {
  // capture_time starts as the camera's own time; cameras with a clock offset are corrected below (applyClocks).
  const ok = db.prepare(`UPDATE images SET meta_status = 'done', meta_error = NULL, width = ?, height = ?, orientation = ?, capture_time = ?, camera_time = ?,
    camera_make = ?, camera_model = ?, body_serial = ?, thumb_path = ?, thumb_w = ?, thumb_h = ? WHERE id = ?`)
  const bad = db.prepare('UPDATE images SET meta_status = ?, meta_error = ? WHERE id = ?')
  transaction(db, () => {
    for (const r of results) {
      if (r.ok) ok.run(r.width ?? null, r.height ?? null, r.orientation ?? null, r.capture_time ?? null, r.capture_time ?? null, r.camera_make ?? null, r.camera_model ?? null,
        r.body_serial ?? null, thumbPathFor(r.id), r.thumb_w ?? null, r.thumb_h ?? null, r.id)
      else bad.run(r.missing ? 'missing' : r.unsupported ? 'unsupported' : 'failed', r.error ?? 'Unknown error', r.id)
    }
    const projects = new Set(results.filter((r) => r.ok).map((r) => (db.prepare('SELECT project_id p FROM images WHERE id = ?').get(r.id) as { p: number } | undefined)?.p))
    for (const p of projects) if (p != null && hasClocks(db, p)) applyClocks(db, p)
  })
}

export function resetFailed(db: Db, projectId: number): number {
  return Number(db.prepare("UPDATE images SET meta_status = 'pending', meta_error = NULL WHERE project_id = ? AND meta_status IN ('failed','missing')").run(projectId).changes)
}

export function setCoverIfMissing(db: Db, projectId: number): void {
  db.prepare(`UPDATE projects SET cover_image_id = (SELECT id FROM images WHERE project_id = ? AND meta_status = 'done' AND thumb_path IS NOT NULL ORDER BY capture_time IS NULL, capture_time, id LIMIT 1)
    WHERE id = ? AND (cover_image_id IS NULL OR cover_image_id NOT IN (SELECT id FROM images WHERE thumb_path IS NOT NULL))`).run(projectId, projectId)
}

export function scanSummary(db: Db, projectId: number): ProjectScanSummary {
  const rows = db.prepare('SELECT meta_status s, COUNT(*) n, SUM(size_bytes) b FROM images WHERE project_id = ? GROUP BY meta_status').all(projectId) as { s: string; n: number; b: number }[]
  const by = Object.fromEntries(rows.map((r) => [r.s, r.n])) as Record<string, number>
  const formats = Object.fromEntries((db.prepare("SELECT ext, COUNT(*) n FROM images WHERE project_id = ? AND meta_status != 'missing' GROUP BY ext").all(projectId) as { ext: string; n: number }[]).map((r) => [r.ext, r.n]))
  const pairs = (db.prepare(`SELECT COUNT(*) n FROM (SELECT companion_key FROM images WHERE project_id = ? AND meta_status != 'missing'
    GROUP BY companion_key HAVING SUM(is_raw) > 0 AND SUM(1 - is_raw) > 0)`).get(projectId) as { n: number }).n
  const dated = (db.prepare("SELECT COUNT(*) n FROM images WHERE project_id = ? AND capture_time IS NOT NULL").get(projectId) as { n: number }).n
  const total = rows.reduce((t, r) => t + (r.s === 'missing' ? 0 : r.n), 0)
  return {
    total,
    totalBytes: rows.reduce((t, r) => t + (r.s === 'missing' ? 0 : r.b ?? 0), 0),
    pending: by.pending ?? 0,
    fingerprinted: (db.prepare("SELECT COUNT(*) n FROM images WHERE project_id = ? AND hash_status = 'done'").get(projectId) as { n: number }).n, done: by.done ?? 0, failed: by.failed ?? 0, unsupported: by.unsupported ?? 0, missing: by.missing ?? 0,
    formats, rawJpegPairs: pairs, withCaptureTime: dated
  }
}

export function listImages(db: Db, projectId: number, opts: { offset: number; limit: number; status?: string }): ImageSummary[] {
  // 'problem' = every photo that could not be read (failed, unsupported or missing).
  const where = opts.status === 'problem' ? "AND meta_status IN ('failed', 'unsupported', 'missing')" : opts.status ? 'AND meta_status = ?' : ''
  const args: (string | number)[] = [projectId]
  if (opts.status && opts.status !== 'problem') args.push(opts.status)
  args.push(opts.limit, opts.offset)
  return db.prepare(`SELECT id, filename, rel_path relPath, ext, size_bytes sizeBytes, width, height, capture_time captureTime,
      camera_make cameraMake, camera_model cameraModel, meta_status metaStatus, meta_error metaError, thumb_path IS NOT NULL hasThumb
    FROM images WHERE project_id = ? ${where} ORDER BY capture_time IS NULL, capture_time, rel_path LIMIT ? OFFSET ?`)
    .all(...args).map((r) => ({ ...(r as object), hasThumb: !!(r as { hasThumb: number }).hasThumb })) as unknown as ImageSummary[]
}

export function sampleDoneImages(db: Db, projectId: number, n: number): { absPath: string; sizeBytes: number }[] {
  return db.prepare("SELECT abs_path absPath, size_bytes sizeBytes FROM images WHERE project_id = ? AND meta_status = 'done' ORDER BY RANDOM() LIMIT ?").all(projectId, n) as unknown as { absPath: string; sizeBytes: number }[]
}

export function clearThumbnails(db: Db): void {
  db.prepare("UPDATE images SET thumb_path = NULL, thumb_w = NULL, thumb_h = NULL, meta_status = CASE WHEN meta_status = 'done' THEN 'pending' ELSE meta_status END").run()
}
