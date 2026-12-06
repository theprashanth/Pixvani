/**
 * Phase 5 quality scoring. Scores are RELATIVE: a photo is compared only with the other shots of its own
 * shot group (same people, same moment). Absolute values are meaningless across scenes — on real photos the
 * sharpest-measuring frames were detailed décor and the lowest included intentional silhouettes — so every
 * metric is turned into a penalty against the best value in the group. Nothing is ever discarded here:
 * a photo that is the only one of its kind has no score at all and stays a unique photo.
 */
import { QUALITY_PRESETS } from '../../../../shared/constants'
import type { FaceState, PersonLabel, QualityConfidence, QualityProfile, QualityScore, QualityTerm, QualityWeights } from '../../../../shared/types'

export interface QFace {
  w: number; h: number; sizePx: number; label: PersonLabel | null
  eyesFound: boolean; blinkLeft: number | null; blinkRight: number | null
  /** MediaPipe smile blendshape 0..1 (read with the eyes). */
  smile?: number | null
  /** YuNet detection confidence (Phase 4). Drops when a face is partly covered or cut by the frame. */
  detScore?: number | null
  /** MediaPipe eye look-down 0..1 (mean of both eyes). */
  lookDown?: number | null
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
/** Smile blendshape at which a face counts as fully smiling (0.35–0.5 soft smile, ≥ 0.55 clear smile on real crops). */
export const SMILE_FULL = 0.6
/** Detection confidence ramp for "partly covered": clean faces score ~0.95; by eye, 0.6–0.8 are faces behind another head,
 *  a hand or the frame edge (and a few statues, which cancel out because they are in every shot of their group). */
export const COVER_CLEAR = 0.9
export const COVER_FULL = 0.65

// Points lost per unit (all × the user's weight).
const P = { eyeClosed: 14, turnedAway: 4, covered: 4, smile: 5, faceHalving: 10, worstFaceHalving: 6, peopleHalving: 6, sceneHalving: 12, highlight: 80, faceClip: 60, shadow: 40, noiseDoubling: 6 }

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const closedness = (f: QFace) => (eyesReadable(f) && f.eyesFound && f.blinkLeft != null && f.blinkRight != null ? clamp01((Math.max(f.blinkLeft, f.blinkRight) - BLINK_OPEN) / (BLINK_CLOSED - BLINK_OPEN)) : 0)

const eyesReadable = (f: QFace) => (f.eyePx != null ? f.eyePx >= EYE_MIN_PX : f.sizePx >= MAIN_FACE_PX)

/** How much a main face counts, by who it is (unnamed people and friends count 1). Measured on the user's own keep /
 *  leave-out choices (2026-12-06, 200 pairs in the wedding, 42 in the reception): the couple at 3 beats 1 (0.868 vs 0.855;
 *  0.976 vs 0.929); family above 1 does not help (×1.5 no change, ×2 and ×3 slightly worse: 0.853), so family stays 1. */
export const LABEL_WEIGHT: Record<string, number> = { bride: 3, groom: 3, family: 1, relative: 1 }

/** Main subjects carry the score; background guests are ignored. The couple counts three times.
 *  A face is a main subject when it is near the largest face in size and big enough to judge: either measurable in
 *  the analysis copy (sharpness) or with eyes read at a trustworthy size (everyone in a wide group photo). */
export function importance(faces: QFace[]): number[] {
  const maxSide = Math.max(0, ...faces.map((f) => Math.sqrt(f.w * f.h)))
  return faces.map((f) => ((f.sizePx < MAIN_FACE_PX && !eyesReadable(f)) || Math.sqrt(f.w * f.h) < MAIN_FACE_RATIO * maxSide ? 0 : (f.label && LABEL_WEIGHT[f.label]) || 1))
}

interface Parts {
  main: number; eyesRead: number; covered: number; coveredPeople: number; closed: number; closedPeople: number; closedCouple: number; turned: number; turnedPeople: number; smiles: number; smiling: number
  faceSharp: number | null; worstFace: number | null; sharp: number; clip: number; faceClip: number; shadow: number; noise: number }

function parts(p: QPhoto): Parts | null {
  if (!p.m) return null
  const imp = importance(p.faces)
  let covered = 0, coveredPeople = 0, eyesRead = 0, closed = 0, closedPeople = 0, closedCouple = 0, turned = 0, turnedPeople = 0, smiles = 0, smiling = 0, fsW = 0, fs = 0, fcW = 0, fc = 0
  const faceLogs: number[] = []
  p.faces.forEach((f, i) => {
    if (!imp[i]) return
    const read = eyesReadable(f) && f.eyesFound
    if (read) eyesRead++
    const c = closedness(f)
    closed += imp[i] * c
    if (c >= 0.5) { closedPeople++; if (f.label === 'bride' || f.label === 'groom') closedCouple++ }
    if (read && f.smile != null) { smiles += imp[i] * clamp01(f.smile / SMILE_FULL); if (f.smile >= SMILE_FULL / 2) smiling++ }
    // Turned away or hidden: big enough to read eyes, but the eye model finds no face (profile, back of the head, a hand or
    // pallu over it). The Phase 4 yaw proxy was not used: it saturates at ~45°, so flattering three-quarter poses read as profiles.
    if (eyesReadable(f) && !f.eyesFound) { turned += imp[i]; turnedPeople++ }
    else if (f.detScore != null && f.sizePx >= MAIN_FACE_PX) {
      const c = clamp01((COVER_CLEAR - f.detScore) / (COVER_CLEAR - COVER_FULL))
      covered += imp[i] * c
      if (c >= 0.5) coveredPeople++
    }
    if (f.sharpness != null && f.sizePx >= MAIN_FACE_PX) { const l = Math.log2(Math.max(1, f.sharpness)); fs += imp[i] * l; fsW += imp[i]; faceLogs.push(l) }
    if (f.clipped != null) { fc += imp[i] * f.clipped; fcW += imp[i] }
  })
  return {
    main: imp.filter((v) => v > 0).length, eyesRead, covered, coveredPeople, closed, closedPeople, closedCouple, turned, turnedPeople, smiles, smiling,
    // The softest measurable main face, so one sharp face cannot hide a blurred one (only meaningful with 2+ faces).
    faceSharp: fsW ? fs / fsW : null, worstFace: faceLogs.length >= 2 ? Math.min(...faceLogs) : null, sharp: Math.log2(Math.max(1, p.m.sharpness)),
    clip: p.m.clippedHighlights, faceClip: fcW ? fc / fcW : 0, shadow: p.m.crushedShadows, noise: Math.log2(Math.max(0.05, p.m.noise))
  }
}

function confidence(profile: QualityProfile, x: Parts): QualityConfidence {
  if (profile === 'scene' || x.main === 0) return 'high' // global metrics are always measured
  const r = x.eyesRead / x.main
  return r >= 0.7 ? 'high' : r >= 0.4 ? 'medium' : 'low'
}

const TERMS: QualityTerm[] = ['eyes', 'turned', 'covered', 'smiles', 'worstFace', 'faceSharp', 'sharp', 'highlights', 'shadows', 'noise']

/** How each face reads, with the same rules the score uses (main subject, eyes, turned away, covered, smiling). */
export function faceStates(faces: QFace[]): FaceState[] {
  const imp = importance(faces)
  return faces.map((f, i) => {
    const readable = eyesReadable(f)
    const turned = readable && !f.eyesFound
    const c = closedness(f)
    const read = readable && f.eyesFound && f.blinkLeft != null && f.blinkRight != null
    return {
      main: imp[i] > 0,
      eyes: !read ? 'unread' : c >= 0.5 ? 'closed' : c >= 0.25 ? 'half' : 'open',
      turned,
      covered: !turned && f.detScore != null && f.sizePx >= MAIN_FACE_PX && clamp01((COVER_CLEAR - f.detScore) / (COVER_CLEAR - COVER_FULL)) >= 0.5,
      smile: read && f.smile != null && f.smile >= SMILE_FULL / 2
    }
  })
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
    covered: Math.min(...ps.map((e) => e.x.covered)), coveredPeople: Math.min(...ps.map((e) => e.x.coveredPeople)),
    turned: Math.min(...ps.map((e) => e.x.turned)), turnedPeople: Math.min(...ps.map((e) => e.x.turnedPeople)), smiles: Math.max(...ps.map((e) => e.x.smiles)),
    worstFace: Math.max(...ps.map((e) => e.x.worstFace ?? -Infinity)),
    faceSharp: Math.max(...ps.map((e) => e.x.faceSharp ?? -Infinity)), sharp: Math.max(...ps.map((e) => e.x.sharp)),
    clip: Math.min(...ps.map((e) => e.x.clip)), faceClip: Math.min(...ps.map((e) => e.x.faceClip)), shadow: Math.min(...ps.map((e) => e.x.shadow)), noise: Math.min(...ps.map((e) => e.x.noise))
  }
  for (const { p, x } of ps) {
    const pen: { term: QualityTerm; pts: number; why: string }[] = []
    // Relative too: in rituals people often look down in every frame; only extra closed eyes versus the best frame count.
    if (x.closed - best.closed > 0.05) {
      const extra = x.closedPeople - best.closedPeople
      const couple = x.closedCouple ? ' (incl. the couple)' : ''
      const why = extra > 0 ? `Eyes closed: ${extra} more main ${extra === 1 ? 'person' : 'people'} than the best shot${couple}` : `Eyes more closed than in the best shot${couple}`
      pen.push({ term: 'eyes', pts: P.eyeClosed * weights.eyes * (x.closed - best.closed), why })
    }
    // Turned away and smiles are relative too: a candid profile is only penalised when another shot of the same people faces the camera.
    if (x.turned - best.turned > 0.05) {
      const extra = x.turnedPeople - best.turnedPeople
      pen.push({ term: 'turned', pts: P.turnedAway * (weights.pose ?? 1) * (x.turned - best.turned), why: extra > 0 ? `Face turned away or hidden: ${extra} more main ${extra === 1 ? 'person' : 'people'} than the best shot` : 'The couple turned away or hidden more than in the best shot' })
    }
    if (x.covered - best.covered > 0.05) {
      const extra = x.coveredPeople - best.coveredPeople
      pen.push({ term: 'covered', pts: P.covered * (weights.pose ?? 1) * (x.covered - best.covered), why: extra > 0 ? `Face partly covered: ${extra} more main ${extra === 1 ? 'person' : 'people'} than the best shot` : 'Faces more covered than in the best shot' })
    }
    if (best.smiles - x.smiles > 0.05) pen.push({ term: 'smiles', pts: P.smile * (weights.expression ?? 1) * (best.smiles - x.smiles), why: 'Fewer smiles than the best shot' })
    if (x.worstFace != null && Number.isFinite(best.worstFace)) pen.push({ term: 'worstFace', pts: P.worstFaceHalving * weights.faceSharpness * Math.max(0, best.worstFace - x.worstFace), why: 'Softest face less sharp than in the best shot' })
    if (x.faceSharp != null && Number.isFinite(best.faceSharp)) pen.push({ term: 'faceSharp', pts: P.faceHalving * weights.faceSharpness * (best.faceSharp - x.faceSharp), why: 'Faces less sharp than the best shot' })
    pen.push({ term: 'sharp', pts: (profile === 'scene' ? P.sceneHalving : P.peopleHalving) * weights.sharpness * (best.sharp - x.sharp), why: 'Less sharp than the best shot' })
    pen.push({ term: 'highlights', pts: weights.exposure * (P.highlight * (x.clip - best.clip) + P.faceClip * (x.faceClip - best.faceClip)), why: 'More blown-out highlights' })
    pen.push({ term: 'shadows', pts: P.shadow * weights.exposure * (x.shadow - best.shadow), why: 'More crushed shadows' })
    pen.push({ term: 'noise', pts: P.noiseDoubling * weights.noise * (x.noise - best.noise), why: 'Noisier' })
    const total = pen.reduce((s, e) => s + e.pts, 0)
    out.set(p.imageId, {
      score: Math.round(Math.max(0, 100 - total)), rank: 0, profile,
      reasons: pen.filter((e) => e.pts >= 2).sort((a, b) => b.pts - a.pts).map((e) => `${e.why} (−${Math.round(e.pts)})`),
      eyesClosed: Math.max(0, x.closedPeople - best.closedPeople),
      mainFaces: x.main, eyesRead: x.eyesRead, confidence: confidence(profile, x),
      terms: Object.fromEntries(TERMS.map((t) => [t, Math.round(10 * pen.filter((e) => e.term === t).reduce((a, e) => a + e.pts, 0)) / 10])) as Record<QualityTerm, number>,
      counts: { closed: x.closedPeople, turned: x.turnedPeople, covered: x.coveredPeople, smiling: x.smiling }
    })
  }
  const order = [...out.entries()].sort((a, b) => b[1].score - a[1].score)
  // Equal scores share a rank (competition ranking: 1, 1, 3).
  order.forEach(([, s], i) => { s.rank = i > 0 && s.score === order[i - 1][1].score ? order[i - 1][1].rank : i + 1 })
  return out
}
