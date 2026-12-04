import type { Db } from '../connection'
import { transaction } from '../connection'
import { selectGroup, uniqueDecision, applyOverride, type Override } from '../../apps/desktop/electron/analysis/selection'
import type { SelectionDecision, SelectionMode, SelectionSummary } from '../../shared/types'
import { listGroups } from './groups'

export function projectMode(db: Db, projectId: number): SelectionMode {
  return ((db.prepare('SELECT selection_mode m FROM projects WHERE id = ?').get(projectId) as { m: string } | undefined)?.m ?? 'strict') as SelectionMode
}

export function loadOverrides(db: Db, projectId: number): Map<number, Override> {
  return new Map((db.prepare('SELECT image_id id, decision FROM selection_overrides WHERE project_id = ?').all(projectId) as { id: number; decision: Override }[]).map((r) => [r.id, r.decision]))
}

/** The user's own choice for one photo; null returns it to the automatic decision. */
export function setOverride(db: Db, imageId: number, decision: Override | null): number {
  const r = db.prepare('SELECT project_id p FROM images WHERE id = ?').get(imageId) as { p: number } | undefined
  if (!r) throw new Error('Photo not found')
  if (decision) db.prepare('INSERT INTO selection_overrides (image_id, project_id, decision) VALUES (?, ?, ?) ON CONFLICT(image_id) DO UPDATE SET decision = excluded.decision').run(imageId, r.p, decision)
  else db.prepare('DELETE FROM selection_overrides WHERE image_id = ?').run(imageId)
  return r.p
}

export function clearOverrides(db: Db, projectId: number): number {
  return Number(db.prepare('DELETE FROM selection_overrides WHERE project_id = ?').run(projectId).changes)
}

export function setProjectMode(db: Db, projectId: number, mode: SelectionMode) {
  db.prepare("UPDATE projects SET selection_mode = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(mode, projectId)
}

/** Every photo's decision for a project (all groups are scored; ~ms per group). */
export function computeSelection(db: Db, projectId: number): Map<number, SelectionDecision> {
  return transaction(db, () => {
    const mode = projectMode(db, projectId), ov = loadOverrides(db, projectId)
    const out = new Map<number, SelectionDecision>()
    for (const g of listGroups(db, projectId, { includeDismissed: true, offset: 0, limit: 1_000_000 })) {
      for (const [id, d] of selectGroup(g, mode, ov)) out.set(id, d)
    }
    for (const { id } of db.prepare('SELECT id FROM images WHERE project_id = ?').all(projectId) as { id: number }[]) {
      if (!out.has(id)) out.set(id, applyOverride(uniqueDecision(), ov.get(id)))
    }
    return out
  })
}

export function selectionSummary(db: Db, projectId: number): SelectionSummary {
  const all = [...computeSelection(db, projectId).values()]
  const c = (k: SelectionDecision['decision']) => all.filter((d) => d.decision === k).length
  return { total: all.length, keep: c('keep'), reject: c('reject'), undecided: c('undecided'), review: all.filter((d) => d.review).length, overrides: all.filter((d) => !d.auto).length, mode: projectMode(db, projectId) }
}
