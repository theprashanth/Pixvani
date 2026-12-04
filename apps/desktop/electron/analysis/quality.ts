/**
 * Phase 5 quality scoring. Scores are RELATIVE: a photo is compared only with the other shots of its own
 * shot group (same people, same moment). Absolute values are meaningless across scenes — on real photos the
 * sharpest-measuring frames were detailed décor and the lowest included intentional silhouettes — so every
 * metric is turned into a penalty against the best value in the group. Nothing is ever discarded here:
 * a photo that is the only one of its kind has no score at all and stays a unique photo.
 */
import { QUALITY_PRESETS } from '../../../../shared/constants'
import type { PersonLabel, QualityProfile, QualityScore, QualityWeights } from '../../../../shared/types'

export interface QFace {
  w: number; h: number; sizePx: number; label: PersonLabel | null
  eyesFound: boolean; blinkLeft: number | null; blinkRight: number | null
  /** Face short side in pixels of the image the eye model saw (the original for small faces); null = measured before v7, use sizePx. */
  eyePx?: number | null
  sharpness: number | null; clipped: number | null
}
export interface QPhoto {
  imageId: number
  m: { sharpness: number; brightness: number; clippedHighlights: number; crushedShadows: number; noise: number } | null
  faces: QFace[]
}

export const DEFAULT_WEIGHTS: QualityWeights = QUALITY_PRESETS.balanced

/** Blink score (MediaPipe) → how closed the eyes look, 0..1. From the real-face comparison: ≥0.6 is nearly always closed. */
export const BLINK_OPEN = 0.25
export const BLINK_CLOSED = 0.6
export const MAIN_FACE_PX = 24
export const MAIN_FACE_RATIO = 0.5
/** Eye readings are trusted from this face size up (px in the image the eye model saw). Wide group shots have
 *  ~20 px faces in the 1600 px copy but 60–110 px in the original, where open and closed eyes read correctly. */
export const EYE_MIN_PX = 48

// Points lost per unit (all × the user's weight).
const P = { eyeClosed: 14, faceHalving: 10, peopleHalving: 6, sceneHalving: 12, highlight: 80, faceClip: 60, shadow: 40, noiseDoubling: 6 }

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const closedness = (f: QFace) => (eyesReadable(f) && f.eyesFound && f.blinkLeft != null && f.blinkRight != null ? clamp01((Math.max(f.blinkLeft, f.blinkRight) - BLINK_OPEN) / (BLINK_CLOSED - BLINK_OPEN)) : 0)

const eyesReadable = (f: QFace) => (f.eyePx != null ? f.eyePx >= EYE_MIN_PX : f.sizePx >= MAIN_FACE_PX)

/** Main subjects carry the score; background guests are ignored. The couple counts three times.
 *  A face is a main subject when it is near the largest face in size and big enough to judge: either measurable in
 *  the analysis copy (sharpness) or with eyes read at a trustworthy size (everyone in a wide group photo). */
export function importance(faces: QFace[]): number[] {
  const maxSide = Math.max(0, ...faces.map((f) => Math.sqrt(f.w * f.h)))
  return faces.map((f) => ((f.sizePx < MAIN_FACE_PX && !eyesReadable(f)) || Math.sqrt(f.w * f.h) < MAIN_FACE_RATIO * maxSide ? 0 : f.label === 'bride' || f.label === 'groom' ? 3 : 1))
}

interface Parts { main: number; closed: number; closedPeople: number; closedCouple: number; faceSharp: number | null; sharp: number; clip: number; faceClip: number; shadow: number; noise: number }

function parts(p: QPhoto): Parts | null {
  if (!p.m) return null
  const imp = importance(p.faces)
  let closed = 0, closedPeople = 0, closedCouple = 0, fsW = 0, fs = 0, fcW = 0, fc = 0
  p.faces.forEach((f, i) => {
    if (!imp[i]) return
    const c = closedness(f)
    closed += imp[i] * c
    if (c >= 0.5) { closedPeople++; if (imp[i] > 1) closedCouple++ }
    if (f.sharpness != null && f.sizePx >= MAIN_FACE_PX) { fs += imp[i] * Math.log2(Math.max(1, f.sharpness)); fsW += imp[i] }
    if (f.clipped != null) { fc += imp[i] * f.clipped; fcW += imp[i] }
  })
  return {
    main: imp.filter((v) => v > 0).length, closed, closedPeople, closedCouple, faceSharp: fsW ? fs / fsW : null, sharp: Math.log2(Math.max(1, p.m.sharpness)),
    clip: p.m.clippedHighlights, faceClip: fcW ? fc / fcW : 0, shadow: p.m.crushedShadows, noise: Math.log2(Math.max(0.05, p.m.noise))
  }
}

/** Scores the members of one shot group against each other. Members without measurements get no score. */
export function scoreGroup(photos: QPhoto[], weights: QualityWeights = DEFAULT_WEIGHTS): Map<number, QualityScore> {
  const out = new Map<number, QualityScore>()
  const ps = photos.map((p) => ({ p, x: parts(p) })).filter((e): e is { p: QPhoto; x: Parts } => e.x != null)
  if (ps.length < 2) return out
  const withFaces = ps.filter((e) => e.x.main > 0).length
  const profile: QualityProfile = withFaces * 2 >= ps.length ? (photos.some((p) => p.faces.some((f) => f.label === 'bride' || f.label === 'groom')) ? 'couple' : 'people') : 'scene'
  const best = {
    closed: Math.min(...ps.map((e) => e.x.closed)), closedPeople: Math.min(...ps.map((e) => e.x.closedPeople)),
    faceSharp: Math.max(...ps.map((e) => e.x.faceSharp ?? -Infinity)), sharp: Math.max(...ps.map((e) => e.x.sharp)),
    clip: Math.min(...ps.map((e) => e.x.clip)), faceClip: Math.min(...ps.map((e) => e.x.faceClip)), shadow: Math.min(...ps.map((e) => e.x.shadow)), noise: Math.min(...ps.map((e) => e.x.noise))
  }
  for (const { p, x } of ps) {
    const pen: { pts: number; why: string }[] = []
    // Relative too: in rituals people often look down in every frame; only extra closed eyes versus the best frame count.
    if (x.closed - best.closed > 0.05) {
      const extra = x.closedPeople - best.closedPeople
      const couple = x.closedCouple ? ' (incl. the couple)' : ''
      const why = extra > 0 ? `Eyes closed: ${extra} more main ${extra === 1 ? 'person' : 'people'} than the best shot${couple}` : `Eyes more closed than in the best shot${couple}`
      pen.push({ pts: P.eyeClosed * weights.eyes * (x.closed - best.closed), why })
    }
    if (x.faceSharp != null && Number.isFinite(best.faceSharp)) pen.push({ pts: P.faceHalving * weights.faceSharpness * (best.faceSharp - x.faceSharp), why: 'Faces less sharp than the best shot' })
    pen.push({ pts: (profile === 'scene' ? P.sceneHalving : P.peopleHalving) * weights.sharpness * (best.sharp - x.sharp), why: 'Less sharp than the best shot' })
    pen.push({ pts: weights.exposure * (P.highlight * (x.clip - best.clip) + P.faceClip * (x.faceClip - best.faceClip)), why: 'More blown-out highlights' })
    pen.push({ pts: P.shadow * weights.exposure * (x.shadow - best.shadow), why: 'More crushed shadows' })
    pen.push({ pts: P.noiseDoubling * weights.noise * (x.noise - best.noise), why: 'Noisier' })
    const total = pen.reduce((s, e) => s + e.pts, 0)
    out.set(p.imageId, {
      score: Math.round(Math.max(0, 100 - total)), rank: 0, profile,
      reasons: pen.filter((e) => e.pts >= 2).sort((a, b) => b.pts - a.pts).map((e) => `${e.why} (−${Math.round(e.pts)})`),
      eyesClosed: Math.max(0, x.closedPeople - best.closedPeople)
    })
  }
  const order = [...out.entries()].sort((a, b) => b[1].score - a[1].score)
  // Equal scores share a rank (competition ranking: 1, 1, 3).
  order.forEach(([, s], i) => { s.rank = i > 0 && s.score === order[i - 1][1].score ? order[i - 1][1].rank : i + 1 })
  return out
}
