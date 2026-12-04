import type { DashboardStats } from '../../shared/types'
import type { Db } from '../connection'
import { computeSelection } from './selection'

const FINALIZED = "('ready_to_export','completed')"

/** Projects whose photos have been analysed and have a selection (Phase 6 onward). */
const REVIEWABLE = "('in_review','ready_to_export','completed')"

/**
 * All values derive from real rows. Analysed = fingerprinted (every processed photo gets one). Selected, filtered %
 * and space saved come from the live selection (the same one Selections and export use) of reviewable projects.
 */
export function getDashboardStats(db: Db): DashboardStats {
  const one = <T>(sql: string) => db.prepare(sql).get() as T

  const { n: totalProjects } = one<{ n: number }>('SELECT COUNT(*) n FROM projects WHERE archived = 0')
  const { n: photosAnalyzed } = one<{ n: number }>(
    'SELECT COUNT(*) n FROM images i JOIN projects p ON p.id = i.project_id AND p.archived = 0 WHERE i.phash IS NOT NULL')
  let total = 0, kept = 0, totalBytes = 0, keptBytes = 0
  for (const { id } of db.prepare(`SELECT id FROM projects WHERE archived = 0 AND status IN ${REVIEWABLE}`).all() as { id: number }[]) {
    const sel = computeSelection(db, id)
    for (const { id: imageId, size } of db.prepare('SELECT id, size_bytes size FROM images WHERE project_id = ?').all(id) as { id: number; size: number }[]) {
      total++; totalBytes += size
      if (sel.get(imageId)?.decision === 'keep') { kept++; keptBytes += size }
    }
  }
  const { n: incompleteProjects } = one<{ n: number }>(
    `SELECT COUNT(*) n FROM projects WHERE archived = 0 AND status NOT IN ${FINALIZED}`)

  return {
    totalProjects,
    photosAnalyzed,
    photosSelected: kept,
    photosFilteredPct: total > 0 ? ((total - kept) / total) * 100 : null,
    exportSpaceSavedBytes: Math.max(0, totalBytes - keptBytes),
    incompleteProjects
  }
}
