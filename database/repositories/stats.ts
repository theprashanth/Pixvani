import type { DashboardStats } from '../../shared/types'
import type { Db } from '../connection'

const FINALIZED = "('ready_to_export','completed')"

/** All values derive from real rows. Filtered % and space saved only count projects with finalized selections. */
export function getDashboardStats(db: Db): DashboardStats {
  const one = <T>(sql: string) => db.prepare(sql).get() as T

  const { n: totalProjects } = one<{ n: number }>('SELECT COUNT(*) n FROM projects WHERE archived = 0')
  const { n: photosAnalyzed } = one<{ n: number }>("SELECT COUNT(*) n FROM images WHERE analysis_status = 'analyzed'")
  const { n: photosSelected } = one<{ n: number }>(
    "SELECT COUNT(*) n FROM selection_decisions WHERE decision = 'selected' AND finalized = 1")
  const fin = one<{ analyzed: number; analyzed_bytes: number | null; selected: number; selected_bytes: number | null }>(`
    SELECT
      COUNT(*) analyzed,
      SUM(i.size_bytes) analyzed_bytes,
      SUM(CASE WHEN d.decision = 'selected' AND d.finalized = 1 THEN 1 ELSE 0 END) selected,
      SUM(CASE WHEN d.decision = 'selected' AND d.finalized = 1 THEN i.size_bytes ELSE 0 END) selected_bytes
    FROM images i
    JOIN projects p ON p.id = i.project_id AND p.status IN ${FINALIZED}
    LEFT JOIN selection_decisions d ON d.image_id = i.id
    WHERE i.analysis_status = 'analyzed'`)
  const { n: incompleteProjects } = one<{ n: number }>(
    `SELECT COUNT(*) n FROM projects WHERE archived = 0 AND status NOT IN ${FINALIZED}`)

  return {
    totalProjects,
    photosAnalyzed,
    photosSelected,
    photosFilteredPct: fin.analyzed > 0 ? ((fin.analyzed - (fin.selected ?? 0)) / fin.analyzed) * 100 : null,
    exportSpaceSavedBytes: Math.max(0, (fin.analyzed_bytes ?? 0) - (fin.selected_bytes ?? 0)),
    incompleteProjects
  }
}
