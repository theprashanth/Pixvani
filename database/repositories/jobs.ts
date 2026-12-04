import type { JobEvent } from '../../shared/types'
import type { Db } from '../connection'

export interface JobRow { id: number; project_id: number; stage: string; status: string; processed: number; total: number | null; failed: number; elapsed_ms: number; checkpoint_json: string | null; error: string | null }

export function createJob(db: Db, projectId: number, stage: string, checkpoint: object): number {
  return Number(db.prepare(`INSERT INTO processing_jobs (project_id, stage, status, checkpoint_json, started_at) VALUES (?, ?, 'running', ?, strftime('%Y-%m-%dT%H:%M:%fZ','now'))`)
    .run(projectId, stage, JSON.stringify(checkpoint)).lastInsertRowid)
}

export function updateJob(db: Db, id: number, patch: { stage?: string; status?: string; processed?: number; total?: number | null; failed?: number; elapsedMs?: number; checkpoint?: object; error?: string | null }): void {
  const sets: string[] = []
  const args: (string | number | null)[] = []
  const add = (col: string, v: string | number | null) => { sets.push(`${col} = ?`); args.push(v) }
  if (patch.stage !== undefined) add('stage', patch.stage)
  if (patch.status !== undefined) add('status', patch.status)
  if (patch.processed !== undefined) add('processed', patch.processed)
  if (patch.total !== undefined) add('total', patch.total)
  if (patch.failed !== undefined) add('failed', patch.failed)
  if (patch.elapsedMs !== undefined) add('elapsed_ms', Math.round(patch.elapsedMs))
  if (patch.checkpoint !== undefined) add('checkpoint_json', JSON.stringify(patch.checkpoint))
  if (patch.error !== undefined) add('error', patch.error)
  if (patch.status && ['done', 'cancelled', 'failed'].includes(patch.status)) sets.push("finished_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')")
  sets.push("updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')")
  db.prepare(`UPDATE processing_jobs SET ${sets.join(', ')} WHERE id = ?`).run(...args, id)
}

export function latestJob(db: Db, projectId: number): JobRow | null {
  return (db.prepare('SELECT * FROM processing_jobs WHERE project_id = ? ORDER BY id DESC LIMIT 1').get(projectId) as unknown as JobRow) ?? null
}

/** Jobs left 'running' by a crash or quit become 'paused' so they can be resumed. Returns affected project ids. */
export function recoverInterruptedJobs(db: Db): number[] {
  const rows = db.prepare("SELECT DISTINCT project_id FROM processing_jobs WHERE status = 'running'").all() as { project_id: number }[]
  db.prepare("UPDATE processing_jobs SET status = 'paused', error = 'Interrupted (application closed)' WHERE status = 'running'").run()
  for (const r of rows) db.prepare("UPDATE projects SET status = 'paused' WHERE id = ? AND status IN ('scanning','analyzing')").run(r.project_id)
  return rows.map((r) => r.project_id)
}

export function addJobEvent(db: Db, projectId: number, level: JobEvent['level'], message: string): JobEvent {
  const id = Number(db.prepare('INSERT INTO job_events (project_id, level, message) VALUES (?, ?, ?)').run(projectId, level, message).lastInsertRowid)
  // Keep the log bounded per project.
  db.prepare('DELETE FROM job_events WHERE project_id = ? AND id <= ?').run(projectId, id - 500)
  return { id, projectId, level, message, createdAt: new Date().toISOString() }
}

export function listJobEvents(db: Db, projectId: number, limit = 200): JobEvent[] {
  return (db.prepare('SELECT id, project_id projectId, level, message, created_at createdAt FROM job_events WHERE project_id = ? ORDER BY id DESC LIMIT ?').all(projectId, limit) as unknown as JobEvent[])
}
