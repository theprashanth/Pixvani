/**
 * Moments: consecutive photos of one scene shot without a long pause (e.g. one ritual step), regardless of
 * who is in each frame. A layer above shot groups: shot groups stay strict (same people, TC3/TC4), moments let
 * the reviewer see and keep a whole ritual together. Thresholds were calibrated on a real wedding folder
 * (AI_MODELS.md): scene cosine ≥ 0.80, gap ≤ 90 s, span ≤ 5 min.
 */
import { cosine } from './faces'

export interface MomentItem { id: number; captureMs: number | null; embedding?: Float32Array | null; phash: bigint }
export const MOMENT_SCENE = 0.8
export const MOMENT_GAP_MS = 90_000
export const MOMENT_MAX_SPAN_MS = 5 * 60_000
const PHASH_FALLBACK = 16 // photos without a scene embedding (not analysed): conservative hash match to the last shot

function popcount64(x: bigint): number { let n = 0; while (x) { x &= x - 1n; n++ } return n }

/** Returns moments as lists of photo ids (≥ 2 photos each), in time order. Photos without a capture time are left out. */
export function findMoments(all: MomentItem[]): number[][] {
  const items = all.filter((x) => x.captureMs != null).sort((a, b) => a.captureMs! - b.captureMs! || a.id - b.id)
  interface Open { ids: MomentItem[]; sum: Float32Array | null; start: number; end: number }
  const open: Open[] = []
  for (const it of items) {
    const t = it.captureMs!
    let home: Open | undefined
    // The photographer may alternate angles, so any still-open moment can continue (most recent first).
    for (let k = open.length - 1; k >= 0 && k >= open.length - 12; k--) {
      const m = open[k]
      if (t - m.end > MOMENT_GAP_MS || t - m.start > MOMENT_MAX_SPAN_MS) continue
      const recent = m.ids.slice(-3)
      let fits: boolean
      if (it.embedding && m.sum && recent.every((r) => r.embedding)) {
        let n = 0
        for (const v of m.sum) n += v * v
        const c = m.sum.map((v) => v / (Math.sqrt(n) || 1))
        fits = cosine(it.embedding, c) >= MOMENT_SCENE && Math.max(...recent.map((r) => cosine(it.embedding!, r.embedding!))) >= MOMENT_SCENE
      } else {
        fits = !it.embedding && popcount64(it.phash ^ m.ids[m.ids.length - 1].phash) <= PHASH_FALLBACK
      }
      if (fits) { home = m; break }
    }
    if (home) {
      home.ids.push(it)
      home.end = t
      if (home.sum && it.embedding) for (let d = 0; d < home.sum.length; d++) home.sum[d] += it.embedding[d]
    } else {
      open.push({ ids: [it], sum: it.embedding ? new Float32Array(it.embedding) : null, start: t, end: t })
    }
  }
  return open.filter((m) => m.ids.length > 1).map((m) => m.ids.map((x) => x.id))
}
