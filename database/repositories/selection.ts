import type { Db } from '../connection'
import { transaction } from '../connection'
import { selectGroup, uniqueDecision, applyOverride, type Override } from '../../apps/desktop/electron/analysis/selection'
import type { ColorLabel, PhotoMark, ReviewPhoto, SelectionDecision, SelectionMode, SelectionSummary, RawPairs } from '../../shared/types'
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
  // A direct choice is the user's own, no longer an answer to a suggestion (answerSuggestions writes it again).
  db.prepare('DELETE FROM suggestion_answers WHERE image_id = ?').run(imageId)
  return r.p
}

/** Several choices at once, all or nothing (Enter in the group viewer: keep one shot, leave out the rest). */
export function setOverrides(db: Db, items: { imageId: number; decision: Override | null }[]): void {
  transaction(db, () => { for (const i of items) setOverride(db, i.imageId, i.decision) })
}

/**
 * Groups that still need a look, in list order: any shot flagged "worth a check" (close call, tie, eyes unreadable,
 * kept because the grouping is uncertain), or an uncertain grouping not yet confirmed. A group is checked once the
 * user chose for any of its shots, pressed "Looks right" or "Keep all" (selectGroup then clears the flags of the rest).
 */
export function listGroupsToCheck(db: Db, projectId: number, offset: number, limit: number) {
  return listGroups(db, projectId, { offset: 0, limit: 1_000_000 })
    .filter((g) => g.members.some((m) => m.selection?.review) || (g.needsReview && !g.manual && !g.members.some((m) => m.selection && !m.selection.auto)))
    .slice(offset, offset + limit)
}

export function clearOverrides(db: Db, projectId: number): number {
  db.prepare('DELETE FROM suggestion_answers WHERE project_id = ?').run(projectId)
  return Number(db.prepare('DELETE FROM selection_overrides WHERE project_id = ?').run(projectId).changes)
}

export function setProjectMode(db: Db, projectId: number, mode: SelectionMode) {
  db.prepare("UPDATE projects SET selection_mode = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(mode, projectId)
}

/**
 * The kept photos to copy on export. For a shot saved as RAW + JPG with both files kept, `pairs` says which to copy:
 * both, only the JPG or only the RAW. A file kept on its own (its twin left out, or no twin) is always copied.
 * Returns the ids and how many such pairs there are.
 */
export function keptFiles(db: Db, projectId: number, pairs: RawPairs = 'both'): { ids: number[]; pairs: number } {
  const sel = computeSelection(db, projectId)
  const kept = new Set([...sel].filter(([, d]) => d.decision === 'keep').map(([id]) => id))
  const both = [...companions(db, projectId)].filter(([raw, jpg]) => kept.has(raw) && kept.has(jpg.id))
  if (pairs !== 'both') for (const [raw, jpg] of both) kept.delete(pairs === 'jpg' ? raw : jpg.id)
  return { ids: [...kept], pairs: both.length }
}

/** RAW files with a JPEG twin (same companion key): RAW id → JPEG id and name. Grouping leaves these RAWs out
 *  (loadDupItems): they travel with their JPEG. */
function companions(db: Db, projectId: number): Map<number, { id: number; filename: string }> {
  const rows = db.prepare(`SELECT r.id raw, j.id jpg, j.filename FROM images r JOIN images j ON j.project_id = r.project_id AND j.companion_key = r.companion_key AND j.is_raw = 0 AND j.meta_status != 'missing'
    WHERE r.project_id = ? AND r.is_raw = 1 AND r.companion_key IS NOT NULL ORDER BY j.id`).all(projectId) as { raw: number; jpg: number; filename: string }[]
  const out = new Map<number, { id: number; filename: string }>()
  for (const r of rows) if (!out.has(r.raw)) out.set(r.raw, { id: r.jpg, filename: r.filename })
  return out
}

/** A RAW follows its JPEG twin's decision; the user's own choice for the RAW still wins. */
function followCompanions(db: Db, projectId: number, out: Map<number, SelectionDecision>, ov: Map<number, Override>) {
  for (const [raw, jpg] of companions(db, projectId)) {
    const j = out.get(jpg.id)
    if (!j) continue
    const d: SelectionDecision = { ...j, auto: true, reason: `RAW file of ${jpg.filename}, which is ${j.decision === 'keep' ? 'kept' : j.decision === 'reject' ? 'left out' : 'undecided'}: the two go together.` }
    out.set(raw, applyOverride(d, ov.get(raw)))
  }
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
    followCompanions(db, projectId, out, ov)
    return out
  })
}

export function selectionSummary(db: Db, projectId: number): SelectionSummary {
  const sel = computeSelection(db, projectId)
  const all = [...sel.values()]
  const c = (k: SelectionDecision['decision']) => all.filter((d) => d.decision === k).length
  // A RAW twin is checked together with its JPEG (same flag, decided together), so a pair counts once as "worth a check".
  const twins = companions(db, projectId)
  const review = [...sel.entries()].filter(([id, d]) => d.review && !(twins.has(id) && sel.get(twins.get(id)!.id)?.review)).length
  // Same rule as listGroupsToCheck, from the decisions already computed (RAW twins are not group members).
  const toCheck = new Set(all.filter((d) => d.review && d.groupId != null).map((d) => d.groupId!))
  // An uncertain grouping not confirmed and with no choice of the user's in it.
  const touched = new Set([...sel.entries()].filter(([id, d]) => !d.auto && d.groupId != null && !twins.has(id)).map(([, d]) => d.groupId!))
  for (const { id } of db.prepare('SELECT id FROM similarity_groups WHERE project_id = ? AND dismissed = 0 AND needs_review = 1 AND manual = 0').all(projectId) as { id: number }[]) if (!touched.has(id)) toCheck.add(id)
  return { total: all.length, keep: c('keep'), reject: c('reject'), undecided: c('undecided'), review, groupsToCheck: toCheck.size, overrides: all.filter((d) => !d.auto).length, mode: projectMode(db, projectId) }
}

const PREVIEWABLE = /\.(jpe?g|png|webp)$/i

/** Every photo of a project with its decision, group and favourite flag, in capture order (review grid). */
export function listReviewPhotos(db: Db, projectId: number): ReviewPhoto[] {
  return transaction(db, () => {
    const mode = projectMode(db, projectId), ov = loadOverrides(db, projectId)
    const info = new Map<number, { groupId: number; kind: ReviewPhoto['groupKind']; size: number; score: number | null; d: SelectionDecision }>()
    for (const g of listGroups(db, projectId, { includeDismissed: true, offset: 0, limit: 1_000_000 })) {
      const sel = selectGroup(g, mode, ov)
      for (const m of g.members) info.set(m.imageId, { groupId: g.id, kind: g.dismissed ? null : g.kind, size: g.dismissed ? 1 : g.members.length, score: m.quality?.score ?? null, d: sel.get(m.imageId)! })
    }
    const all = new Map<number, SelectionDecision>([...info].map(([id, i]) => [id, i.d]))
    for (const { id } of db.prepare('SELECT id FROM images WHERE project_id = ?').all(projectId) as { id: number }[]) if (!all.has(id)) all.set(id, applyOverride(uniqueDecision(), ov.get(id)))
    followCompanions(db, projectId, all, ov)
    const fav = new Set((db.prepare('SELECT image_id id FROM favourites WHERE project_id = ?').all(projectId) as { id: number }[]).map((r) => r.id))
    const marks = new Map((db.prepare('SELECT image_id id, rating, color FROM photo_marks WHERE project_id = ?').all(projectId) as { id: number; rating: number; color: ColorLabel | null }[]).map((r) => [r.id, r]))
    // Who is in each photo (person clusters); a RAW twin shows the people of its JPEG too.
    const people = new Map<number, Set<number>>()
    for (const f of db.prepare('SELECT DISTINCT image_id id, cluster_id c FROM faces WHERE project_id = ? AND cluster_id IS NOT NULL').all(projectId) as { id: number; c: number }[]) {
      const set = people.get(f.id) ?? new Set<number>(); set.add(f.c); people.set(f.id, set)
    }
    for (const [raw, jpg] of companions(db, projectId)) {
      const j = people.get(jpg.id)
      if (j) people.set(raw, new Set([...(people.get(raw) ?? []), ...j]))
    }
    const rows = db.prepare(`SELECT id, filename, capture_time captureTime, width, height, thumb_path IS NOT NULL hasThumb FROM images
      WHERE project_id = ? ORDER BY capture_time IS NULL, capture_time, rel_path`).all(projectId) as { id: number; filename: string; captureTime: string | null; width: number | null; height: number | null; hasThumb: number }[]
    return rows.map((r) => {
      const i = info.get(r.id)
      return {
        imageId: r.id, filename: r.filename, captureTime: r.captureTime, width: r.width, height: r.height, hasThumb: !!r.hasThumb, previewable: PREVIEWABLE.test(r.filename),
        groupId: i?.kind ? i.groupId : null, groupKind: i?.kind ?? null, groupSize: i?.size ?? 1, score: i?.score ?? null,
        selection: all.get(r.id)!, favourite: fav.has(r.id), rating: marks.get(r.id)?.rating ?? 0, color: marks.get(r.id)?.color ?? null,
        people: [...(people.get(r.id) ?? [])]
      }
    })
  })
}

/** Sets a photo's rating and/or colour label (a field left out is kept). A photo with neither has no row. */
export function setMark(db: Db, imageId: number, mark: Partial<PhotoMark>) {
  const r = db.prepare('SELECT project_id p FROM images WHERE id = ?').get(imageId) as { p: number } | undefined
  if (!r) throw new Error('Photo not found')
  const cur = (db.prepare('SELECT rating, color FROM photo_marks WHERE image_id = ?').get(imageId) as PhotoMark | undefined) ?? { rating: 0, color: null }
  const next: PhotoMark = { rating: mark.rating ?? cur.rating, color: mark.color === undefined ? cur.color : mark.color }
  if (!next.rating && !next.color) { db.prepare('DELETE FROM photo_marks WHERE image_id = ?').run(imageId); return next }
  db.prepare(`INSERT INTO photo_marks (image_id, project_id, rating, color) VALUES (?, ?, ?, ?)
    ON CONFLICT(image_id) DO UPDATE SET rating = excluded.rating, color = excluded.color, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`).run(imageId, r.p, next.rating, next.color)
  return next
}

export function setFavourite(db: Db, imageId: number, on: boolean) {
  const r = db.prepare('SELECT project_id p FROM images WHERE id = ?').get(imageId) as { p: number } | undefined
  if (!r) throw new Error('Photo not found')
  if (on) db.prepare('INSERT OR IGNORE INTO favourites (image_id, project_id) VALUES (?, ?)').run(imageId, r.p)
  else db.prepare('DELETE FROM favourites WHERE image_id = ?').run(imageId)
}
