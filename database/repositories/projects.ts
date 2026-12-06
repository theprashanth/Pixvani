import type { CreateProjectInput, Project, ProjectSource, ProjectStatus } from '../../shared/types'
import { transaction, type Db } from '../connection'

interface ProjectRow {
  id: number; name: string; event_type: string; event_date: string | null; notes: string | null
  destination_path: string; selection_mode: string; preferences_json: string; status: string
  archived: number; created_at: string; updated_at: string
  image_count: number; selected_count: number; cover_id: number | null
}
interface SourceRow { id: number; project_id: number; path: string; recursive: number; volume_path: string | null; photo_count: number | null; total_bytes: number | null }

const BASE_SELECT = `
  SELECT p.*,
    (SELECT COUNT(*) FROM images i WHERE i.project_id = p.id AND i.meta_status != 'missing') AS image_count,
    (SELECT COUNT(*) FROM selection_decisions d WHERE d.project_id = p.id AND d.decision = 'selected') AS selected_count,
    (SELECT id FROM images i WHERE i.id = p.cover_image_id AND i.thumb_path IS NOT NULL) AS cover_id
  FROM projects p`

function mapSource(r: SourceRow): ProjectSource {
  return { id: r.id, path: r.path, recursive: !!r.recursive, volumePath: r.volume_path, photoCount: r.photo_count, totalBytes: r.total_bytes }
}

function hydrate(db: Db, rows: ProjectRow[]): Project[] {
  if (rows.length === 0) return []
  const ids = rows.map((r) => r.id)
  const srcRows = db.prepare(`SELECT * FROM project_sources WHERE project_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`).all(...ids) as unknown as SourceRow[]
  const byProject = new Map<number, ProjectSource[]>()
  for (const s of srcRows) {
    const list = byProject.get(s.project_id) ?? []
    list.push(mapSource(s))
    byProject.set(s.project_id, list)
  }
  return rows.map((r) => {
    const sources = byProject.get(r.id) ?? []
    const scanned = sources.reduce((n, s) => n + (s.photoCount ?? 0), 0)
    return {
      id: r.id,
      name: r.name,
      eventType: r.event_type as Project['eventType'],
      eventDate: r.event_date,
      notes: r.notes,
      destinationPath: r.destination_path,
      selectionMode: r.selection_mode as Project['selectionMode'],
      preferences: JSON.parse(r.preferences_json),
      status: r.status as ProjectStatus,
      archived: !!r.archived,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      sources,
      totalPhotos: r.image_count > 0 ? r.image_count : scanned,
      selectedPhotos: r.selected_count,
      coverImageId: r.cover_id
    }
  })
}

export function listProjects(db: Db, opts: { includeArchived?: boolean; limit?: number } = {}): Project[] {
  const where = opts.includeArchived ? '' : 'WHERE p.archived = 0'
  const limit = opts.limit ? `LIMIT ${Math.max(1, Math.floor(opts.limit))}` : ''
  const rows = db.prepare(`${BASE_SELECT} ${where} ORDER BY p.created_at DESC, p.id DESC ${limit}`).all() as unknown as ProjectRow[]
  return hydrate(db, rows)
}

export function getProject(db: Db, id: number): Project | null {
  const row = db.prepare(`${BASE_SELECT} WHERE p.id = ?`).get(id) as unknown as ProjectRow | undefined
  return row ? hydrate(db, [row])[0] : null
}

export function createProject(
  db: Db,
  input: CreateProjectInput,
  sourceMeta: Record<string, { volumePath: string | null; photoCount: number | null; totalBytes: number | null }> = {}
): Project {
  const id = transaction(db, () => {
    const res = db.prepare(`INSERT INTO projects (name, event_type, event_date, notes, destination_path, selection_mode, preferences_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      input.name.trim(), input.eventType, input.eventDate, input.notes, input.destinationPath,
      input.selectionMode, JSON.stringify(input.preferences)
    )
    const pid = Number(res.lastInsertRowid)
    const ins = db.prepare('INSERT INTO project_sources (project_id, path, recursive, volume_path, photo_count, total_bytes) VALUES (?, ?, ?, ?, ?, ?)')
    for (const s of input.sources) {
      const m = sourceMeta[s.path]
      ins.run(pid, s.path, s.recursive ? 1 : 0, m?.volumePath ?? null, m?.photoCount ?? null, m?.totalBytes ?? null)
    }
    return pid
  })
  return getProject(db, id)!
}

function touch(db: Db, id: number, set: string, ...args: (string | number)[]): Project {
  const res = db.prepare(`UPDATE projects SET ${set}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(...args, id)
  if (res.changes === 0) throw new Error(`Project ${id} not found`)
  return getProject(db, id)!
}

export const renameProject = (db: Db, id: number, name: string) => touch(db, id, 'name = ?', name.trim())
/** Where exports go from now on (the caller checks the folder). Earlier exports stay where they were written. */
export const setProjectDestination = (db: Db, id: number, destinationPath: string) => touch(db, id, 'destination_path = ?', destinationPath)
export const setProjectArchived = (db: Db, id: number, archived: boolean) => touch(db, id, 'archived = ?', archived ? 1 : 0)
export const setProjectStatus = (db: Db, id: number, status: ProjectStatus) => touch(db, id, 'status = ?', status)

/** Deletes Pixvani's records for a project (cascades to images/decisions/jobs). Never touches files on disk. */
export function removeProject(db: Db, id: number): void {
  const res = db.prepare('DELETE FROM projects WHERE id = ?').run(id)
  if (res.changes === 0) throw new Error(`Project ${id} not found`)
}
