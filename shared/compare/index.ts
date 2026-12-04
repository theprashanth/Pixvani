import type { QualityScore, QualityTerm } from '../types'

/** One line of a side-by-side comparison. better: which side wins on this aspect; pts: how many score points it is worth. */
export interface ShotDiff { term: QualityTerm; label: string; left: string; right: string; better: 'left' | 'right'; pts: number }

const LABEL: Record<QualityTerm, string> = {
  eyes: 'Eyes closed', turned: 'Faces turned away or hidden', covered: 'Faces partly covered', smiles: 'Smiles',
  worstFace: 'Softest face', faceSharp: 'Face sharpness', sharp: 'Overall sharpness', highlights: 'Blown-out highlights', shadows: 'Crushed shadows', noise: 'Noise'
}
const people = (n: number) => `${n} ${n === 1 ? 'person' : 'people'}`
/** Differences under this many points are measurement noise and not shown. */
export const MIN_DIFF_PTS = 1

/**
 * Compares two shots of the same group aspect by aspect. Both scores lose points against the same best shot, so the
 * difference of a term is exactly what separates the two. Sorted by weight, largest first.
 */
export function compareShots(left: QualityScore, right: QualityScore): ShotDiff[] {
  const out: ShotDiff[] = []
  for (const term of Object.keys(LABEL) as QualityTerm[]) {
    const d = (left.terms[term] ?? 0) - (right.terms[term] ?? 0)
    if (Math.abs(d) < MIN_DIFF_PTS) continue
    const better = d > 0 ? 'right' : 'left'
    let l: string, r: string
    if (term === 'eyes') { l = people(left.counts.closed); r = people(right.counts.closed) }
    else if (term === 'turned') { l = people(left.counts.turned); r = people(right.counts.turned) }
    else if (term === 'covered') { l = people(left.counts.covered); r = people(right.counts.covered) }
    else if (term === 'smiles') { l = `${left.counts.smiling} smiling`; r = `${right.counts.smiling} smiling` }
    else { l = better === 'left' ? 'better' : 'worse'; r = better === 'right' ? 'better' : 'worse' }
    // Counts can tie while the measure differs (e.g. eyes half closed): say so instead of "2 people vs 2 people".
    if (l === r) { l = better === 'left' ? 'better' : 'worse'; r = better === 'right' ? 'better' : 'worse' }
    out.push({ term, label: LABEL[term], left: l, right: r, better, pts: Math.round(Math.abs(d)) })
  }
  return out.sort((a, b) => b.pts - a.pts)
}
