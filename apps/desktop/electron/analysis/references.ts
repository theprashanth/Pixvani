/**
 * Reference photos → person labels. The user supplies a few photos of the bride, groom and family; each anonymous
 * person cluster gets the role whose reference faces it matches best. Pure and unit-tested; the DB side is in
 * database/repositories/references.ts.
 */
import type { PersonLabel } from '../../../../shared/types'
import { cosine } from './faces'

/** A cluster matches a role when the median of its faces' best similarity to that role's references reaches this.
 *  Checked by eye on two real folders, references from one folder labelling the other (AI_MODELS.md): true matches
 *  0.54–0.70, wrong ones (a guest labelled groom, mixed clusters of young women) 0.41–0.47. A wrong bride/groom label
 *  counts a stranger 3×, so this is stricter than the person-cluster threshold ... */
export const REF_MATCH = 0.5
/** ... and beats the next role by this much (bride vs groom never ambiguous). */
export const REF_MARGIN = 0.05

export interface RefFace { label: PersonLabel; emb: Float32Array }
export interface ClusterFaces { id: number; embs: Float32Array[] }

const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

/** For each cluster that clearly matches one role: that role and the match strength. */
export function matchReferences(clusters: ClusterFaces[], refs: RefFace[]): Map<number, { label: PersonLabel; sim: number }> {
  const out = new Map<number, { label: PersonLabel; sim: number }>()
  const labels = [...new Set(refs.map((r) => r.label))]
  if (!labels.length) return out
  for (const c of clusters) {
    if (!c.embs.length) continue
    const scores = labels.map((label) => {
      const rs = refs.filter((r) => r.label === label)
      return { label, sim: median(c.embs.map((e) => Math.max(...rs.map((r) => cosine(e, r.emb))))) }
    }).sort((a, b) => b.sim - a.sim)
    const [best, next] = scores
    if (best.sim >= REF_MATCH && (!next || best.sim - next.sim >= REF_MARGIN)) out.set(c.id, best)
  }
  return out
}
