import type { Db } from '../connection'
import { transaction } from '../connection'
import type { ExportOptions, ExportRecord, ExportStatus, SelectionMode } from '../../shared/types'

const COLS = `e.id, e.project_id projectId, e.folder, e.mode, e.status, e.total, e.total_bytes totalBytes, e.report_csv reportCsv, e.report_html reportHtml,
  e.error, e.started_at startedAt, e.finished_at finishedAt, e.xmp_sidecars xmpSidecars, e.xmp_embed xmpEmbed,
  (SELECT COUNT(*) FROM export_items i WHERE i.export_id = e.id AND i.status = 'copied') copied,
  (SELECT COUNT(*) FROM export_items i WHERE i.export_id = e.id AND i.status = 'skipped') skipped,
  (SELECT COUNT(*) FROM export_items i WHERE i.export_id = e.id AND i.status = 'failed') failed`

const toRecord = (r: Record<string, unknown>): ExportRecord => ({ ...r, xmpSidecars: !!r.xmpSidecars, xmpEmbed: !!r.xmpEmbed }) as unknown as ExportRecord
export function getExport(db: Db, id: number): ExportRecord | null {
  const r = db.prepare(`SELECT ${COLS} FROM exports e WHERE e.id = ?`).get(id) as Record<string, unknown> | undefined
  return r ? toRecord(r) : null
}
export function listExports(db: Db, projectId?: number): ExportRecord[] {
  return (db.prepare(`SELECT ${COLS} FROM exports e ${projectId ? 'WHERE e.project_id = ?' : ''} ORDER BY e.id DESC`).all(...(projectId ? [projectId] : [])) as Record<string, unknown>[]).map(toRecord)
}
/** The latest unfinished export of a project (paused, failed or interrupted while running). */
export function resumableExport(db: Db, projectId: number): ExportRecord | null {
  const r = db.prepare(`SELECT id FROM exports WHERE project_id = ? AND status IN ('running', 'paused', 'failed') ORDER BY id DESC LIMIT 1`).get(projectId) as { id: number } | undefined
  return r ? getExport(db, r.id) : null
}

export interface ExportItemInput { imageId: number; relDest: string; bytes: number }
export function createExport(db: Db, projectId: number, folder: string, mode: SelectionMode, items: ExportItemInput[], opts: ExportOptions = { xmpSidecars: false, xmpEmbed: false }): number {
  return transaction(db, () => {
    const id = Number(db.prepare('INSERT INTO exports (project_id, folder, mode, status, total, total_bytes, xmp_sidecars, xmp_embed) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(projectId, folder, mode, 'running', items.length, items.reduce((t, i) => t + i.bytes, 0), opts.xmpSidecars ? 1 : 0, opts.xmpEmbed ? 1 : 0).lastInsertRowid)
    const ins = db.prepare('INSERT INTO export_items (export_id, image_id, rel_dest) VALUES (?, ?, ?)')
    for (const i of items) ins.run(id, i.imageId, i.relDest)
    return id
  })
}

export interface PendingItem { imageId: number; relDest: string; absPath: string; sizeBytes: number; filename: string }
export function pendingItems(db: Db, exportId: number, limit = 50): PendingItem[] {
  return db.prepare(`SELECT x.image_id imageId, x.rel_dest relDest, i.abs_path absPath, i.size_bytes sizeBytes, i.filename FROM export_items x JOIN images i ON i.id = x.image_id
    WHERE x.export_id = ? AND x.status = 'pending' ORDER BY x.rowid LIMIT ?`).all(exportId, limit) as unknown as PendingItem[]
}
export function doneBytes(db: Db, exportId: number): number {
  return (db.prepare(`SELECT COALESCE(SUM(i.size_bytes), 0) b FROM export_items x JOIN images i ON i.id = x.image_id WHERE x.export_id = ? AND x.status IN ('copied', 'skipped')`).get(exportId) as { b: number }).b
}
export function finishItem(db: Db, exportId: number, imageId: number, r: { status: 'copied' | 'skipped' | 'failed'; finalRel?: string | null; sha256?: string | null; error?: string | null; meta?: string | null }) {
  db.prepare('UPDATE export_items SET status = ?, final_rel = ?, sha256 = ?, error = ?, meta = ? WHERE export_id = ? AND image_id = ?')
    .run(r.status, r.finalRel ?? null, r.sha256 ?? null, r.error ?? null, r.meta ?? null, exportId, imageId)
}
/** Failed items go back to pending (retry on resume). */
export function retryFailed(db: Db, exportId: number): number {
  return Number(db.prepare("UPDATE export_items SET status = 'pending', error = NULL WHERE export_id = ? AND status = 'failed'").run(exportId).changes)
}
export function setExportStatus(db: Db, id: number, status: ExportStatus, extra: { error?: string | null; reportCsv?: string; reportHtml?: string } = {}) {
  const fin = status === 'done' || status === 'cancelled'
  db.prepare(`UPDATE exports SET status = ?, error = ?, report_csv = COALESCE(?, report_csv), report_html = COALESCE(?, report_html),
    finished_at = CASE WHEN ? THEN strftime('%Y-%m-%dT%H:%M:%fZ','now') ELSE finished_at END WHERE id = ?`)
    .run(status, extra.error ?? null, extra.reportCsv ?? null, extra.reportHtml ?? null, fin ? 1 : 0, id)
}
/** Exports left 'running' by a crash become 'paused' so they can be resumed. */
export function recoverInterruptedExports(db: Db): number {
  return Number(db.prepare("UPDATE exports SET status = 'paused', error = 'Interrupted (Pixvani closed)' WHERE status = 'running'").run().changes)
}
export interface ExportedRow { imageId: number; status: string; finalRel: string | null; sha256: string | null; error: string | null; meta: string | null }
export function exportRows(db: Db, exportId: number): Map<number, ExportedRow> {
  return new Map((db.prepare('SELECT image_id imageId, status, final_rel finalRel, sha256, error, meta FROM export_items WHERE export_id = ?').all(exportId) as unknown as ExportedRow[]).map((r) => [r.imageId, r]))
}
