/**
 * Phase 6: which photos to keep. Pure and unit-tested; computed fresh from the current groups and scores, so it never
 * goes stale when groups are edited or weights change. Only the user's own keep/reject choices are stored.
 *
 * Rules (HANDOFF.md, PRODUCT_SPEC.md):
 * - Unique photos (in no group, or in a group the user dismissed) are always kept.
 * - Exact / visually identical copies: the group's representative (best copy) is kept.
 * - Similar shots: the best per *shot group* is kept. A photo is never left out on score alone: it must be in a
 *   confidently grouped set with a better shot. Uncertain groups keep every shot and are flagged for review.
 * - Balanced / Conservative also keep up to two alternatives that are visibly different and close in score. Whether
 *   the user would "keep both" could not be predicted from any measurement (AI_MODELS.md), so this is a safety net,
 *   not a claim of a meaningful variation.
 * - Manual: nothing in a group is decided automatically; unique photos are still kept.
 */
import type { DuplicateGroup, SelectionDecision, SelectionMode } from '../../../../shared/types'

/** Balanced / Conservative alternatives: at most this many per group, ... */
export const MAX_ALTERNATIVES = 2
/** ... no more than this many points below the best, ... */
export const ALT_MAX_GAP = 15
/** ... and at least this pHash distance (of 64) from every shot already kept (not a near-identical frame). */
export const ALT_MIN_PHASH = 10

/** A left-out shot this close to the best (points) is a close call: still left out, and the reason says so, but it is NOT
 *  flagged for review. 2026-12-05: close calls and ties made 72 of the 111 groups in the real project's To check queue; two
 *  shots within a point are equally good, so asking which one is work with nothing to gain (the user's one kept-over-pick
 *  shot was 28 points behind). What is flagged: uncertain grouping and picks whose eyes could not be read. */
export const CLOSE_GAP = 1

export type Override = 'keep' | 'reject'
export type SelGroup = Pick<DuplicateGroup, 'id' | 'kind' | 'representativeId' | 'confidenceLabel' | 'needsReview' | 'dismissed'> & {
  /** Confirmed or edited by the user ("Looks right", split, merge…). */
  manual?: boolean
  members: (Pick<DuplicateGroup['members'][number], 'imageId' | 'filename' | 'quality'> & { phash?: string | null })[]
}

function hamming(a: string | null | undefined, b: string | null | undefined): number | null {
  if (!a || !b || a.length !== b.length) return null
  let d = 0
  for (let i = 0; i < a.length; i += 8) {
    let x = parseInt(a.slice(i, i + 8), 16) ^ parseInt(b.slice(i, i + 8), 16)
    while (x) { d += x & 1; x >>>= 1 }
  }
  return d
}

export function uniqueDecision(): SelectionDecision {
  return { decision: 'keep', reason: 'Unique photo: always kept.', review: false, auto: true, groupId: null }
}

export function applyOverride(d: SelectionDecision, o: Override | undefined): SelectionDecision {
  if (!o) return d
  return { ...d, decision: o, auto: false, review: false, reason: o === 'keep' ? 'Kept by you.' : 'Left out by you.' }
}

/** Decisions for every member of one group. */
export function selectGroup(g: SelGroup, mode: SelectionMode, overrides: Map<number, Override> = new Map()): Map<number, SelectionDecision> {
  const out = decide(g, mode, overrides)
  // A group the user has looked at is checked: once they chose for any shot (or confirmed the group), the shots they left
  // as they were keep the automatic decision without the "worth a check" flag. Flagged shots are always kept, so nothing
  // is lost; undecided shots (Manual mode) still wait for a choice.
  if (g.manual || g.members.some((m) => overrides.has(m.imageId))) {
    for (const [id, d] of out) if (d.auto && d.review && d.decision !== 'undecided') out.set(id, { ...d, review: false })
  }
  return out
}

function decide(g: SelGroup, mode: SelectionMode, overrides: Map<number, Override>): Map<number, SelectionDecision> {
  const out = new Map<number, SelectionDecision>()
  const put = (id: number, d: Omit<SelectionDecision, 'groupId' | 'auto'>) => out.set(id, applyOverride({ ...d, groupId: g.id, auto: true }, overrides.get(id)))
  const n = g.members.length
  if (g.dismissed) { for (const m of g.members) out.set(m.imageId, applyOverride(uniqueDecision(), overrides.get(m.imageId))); return out }
  if (mode === 'manual') {
    for (const m of g.members) put(m.imageId, { decision: 'undecided', reason: 'Manual review: you choose.', review: true })
    return out
  }

  if (g.kind !== 'similar') {
    const keep = g.members.find((m) => m.imageId === g.representativeId) ?? g.members[0]
    const why = g.kind === 'exact' ? 'Exact copy of' : 'Same picture as'
    for (const m of g.members) {
      if (m === keep) put(m.imageId, { decision: 'keep', reason: g.kind === 'exact' ? `Kept one of ${n} identical files.` : `Highest-resolution copy of ${n}.`, review: false })
      else put(m.imageId, { decision: 'reject', reason: `${why} ${keep.filename}, which is kept.`, review: false })
    }
    return out
  }

  const uncertain = g.needsReview || g.confidenceLabel === 'low' || (mode === 'conservative' && g.confidenceLabel !== 'high')
  if (uncertain) {
    for (const m of g.members) put(m.imageId, { decision: 'keep', reason: `Grouping is uncertain (${g.confidenceLabel} confidence): all ${n} shots kept for you to check.`, review: true })
    return out
  }

  // Rank: score, then the group's representative, then capture order (members arrive in capture order).
  const order = g.members.map((m, i) => ({ m, i, s: m.quality?.score ?? 0 }))
    .sort((a, b) => b.s - a.s || Number(b.m.imageId === g.representativeId) - Number(a.m.imageId === g.representativeId) || a.i - b.i)
  const best = order[0]
  const kept = [best]
  if (mode !== 'strict') {
    for (const c of order.slice(1)) {
      if (kept.length > MAX_ALTERNATIVES) break
      if (best.s - c.s > ALT_MAX_GAP) continue
      const far = kept.every((k) => (hamming(k.m.phash, c.m.phash) ?? 0) >= ALT_MIN_PHASH)
      if (far) kept.push(c)
    }
  }
  const lowConf = best.m.quality?.confidence === 'low'
  const close = order.filter((c) => !kept.includes(c) && best.s - c.s <= CLOSE_GAP)
  for (const c of order) {
    if (c === best) {
      put(c.m.imageId, { decision: 'keep', reason: n === 1 ? 'Only shot in its group.' : `Best of ${n} similar shots.${lowConf ? ' Eyes could not be read on most faces, so check this pick.' : ''}${close.length ? ` Close call: ${close.length === 1 ? 'another shot is' : `${close.length} shots are`} within ${CLOSE_GAP} point${CLOSE_GAP === 1 ? '' : 's'}.` : ''}`, review: lowConf })
    } else if (kept.includes(c)) {
      put(c.m.imageId, { decision: 'keep', reason: `Kept as an alternative: visibly different from the best shot and ${best.s - c.s} point(s) behind it.`, review: false })
    } else {
      const reasons = c.m.quality?.reasons ?? []
      const gap = best.s - c.s
      put(c.m.imageId, {
        decision: 'reject',
        reason: gap > 0
          ? `${gap <= CLOSE_GAP ? `Close call (${gap} point${gap === 1 ? '' : 's'} behind): ` : ''}${best.m.filename} is better${reasons.length ? `: this shot has ${reasons.slice(0, 2).join('; ').toLowerCase()}` : ''}.`
          : `Same score as ${best.m.filename}, which is kept; no measurable difference.`,
        review: false
      })
    }
  }
  return out
}
