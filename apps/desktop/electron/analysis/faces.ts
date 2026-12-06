/**
 * Face-set and scene evidence for similar-shot grouping (Phase 4), plus anonymous person clustering.
 * Pure and deterministic. Thresholds come from the M4 benchmark in AI_MODELS.md (SFace cosine:
 * different people 99th percentile 0.26, same person 5th percentile 0.29; DINOv2 near-duplicates
 * 5th percentile 0.89, different photos 99th percentile 0.66).
 */

export interface FaceVec {
  emb: Float32Array      // SFace 128-D, L2-normalised
  x: number; y: number; w: number; h: number // normalised bbox in the oriented image
  sizePx: number         // short side in the 1600 px analysis image
  score: number          // detector confidence
  yaw: number            // -1..1 rough head turn
  roll?: number          // degrees, eye-line tilt
  eyeRatio?: number      // inter-eye distance / box width (≈0.4 frontal, <0.25 profile)
}

/** Crowd shots: from this many significant faces, matching tolerates a share of unmatched faces. */
export const CROWD_FACES = 8
/** Share of a crowd's significant faces that may be unmatched (out of frame, hidden) between two frames. */
export const CROWD_TOLERANCE = 0.15
/** A crowd match is only uncertain when an unmatched clear face is this big relative to the photo's largest face (a main person,
 *  not a guest drifting at mid-size). From 10160220: below 0.8 the tolerated faces were background guests in every checked group. */
export const CROWD_LEAD_UNCERTAIN = 0.8
/** A crowd match is confident ("strong") at this face similarity; true bursts match ~0.9, small wide-shot faces of strangers 0.3–0.5. */
export const CROWD_STRONG_SIM = 0.6
/** Share of the smaller photo's significant faces that must match strongly before crowd tolerance applies outside a burst.
 *  10160220 stage group photos (different guests with the couple): 0.19–0.50; real crowd bursts: 0.76–0.95. */
export const CROWD_STRONG_SHARE = 0.65

/** Eye distance / face width from the 5 YuNet landmarks (normalised to the image, so pass the image aspect). */
export function eyeRatio(landmarks: number[], w: number, aspect: number): number {
  const dx = (landmarks[2] - landmarks[0]) * aspect, dy = landmarks[3] - landmarks[1]
  return Math.hypot(dx, dy) / Math.max(w * aspect, 1e-6)
}

/**
 * A face whose embedding is reliable enough to identify someone: frontal-ish, upright, clear and big enough.
 * Profiles and tilted/blurred faces are real faces, but SFace embeddings of them are unreliable and tend to
 * collapse into one catch-all "person" (measured on the public-domain sample, AI_MODELS.md).
 */
export function identifiable(f: { sizePx: number; score: number; yaw?: number; roll?: number; eyeRatio?: number }): boolean {
  return f.sizePx >= 28 && f.score >= 0.75 && Math.abs(f.yaw ?? 0) <= 0.6 && Math.abs(f.roll ?? 0) <= 35 && (f.eyeRatio ?? 1) >= 0.25
}

/** Two faces are the same person at or above this cosine similarity. */
export const FACE_MATCH = 0.3
/** Person clusters use a stricter threshold, so different people are not merged. */
export const PERSON_CLUSTER = 0.4
/** Photos whose scene embeddings are below this are different moments, whatever their hashes say. */
export const SCENE_MIN = 0.7
/** Scene similarity strong enough to relax pHash for a drifting sequence of the same people. */
export const SCENE_STRONG = 0.85
/** Faces smaller than this (px) are background faces: too small to identify or to decide a grouping. */
export const MIN_SIGNIFICANT_PX = 24
/** A face is a main subject when its side is at least this share of the largest face in the photo. */
export const MAIN_SUBJECT_RATIO = 0.5

export function cosine(a: Float32Array, b: Float32Array): number {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

/** Faces that should decide grouping: the main subjects (at least half the size of the largest face), not background guests. */
export function significant(faces: FaceVec[]): FaceVec[] {
  if (faces.length === 0) return []
  const maxSide = Math.max(...faces.map((f) => Math.sqrt(f.w * f.h)))
  return faces.filter((f) => f.sizePx >= MIN_SIGNIFICANT_PX && Math.sqrt(f.w * f.h) >= MAIN_SUBJECT_RATIO * maxSide)
}

/** A face that might be missing from another frame because of occlusion or a turn, not because the person left. */
function weakFace(f: FaceVec): boolean {
  const edge = f.x < 0.02 || f.y < 0.02 || f.x + f.w > 0.98 || f.y + f.h > 0.98
  return !identifiable(f) || edge
}

/** Maximum-weight assignment (Hungarian, O(n³)) on similarity; returns pairs [i, j, sim] with sim ≥ minSim. */
export function assign(sim: number[][], minSim: number): [number, number, number][] {
  const n = sim.length, m = n ? sim[0].length : 0
  if (!n || !m) return []
  const N = Math.max(n, m)
  const cost = (i: number, j: number) => (i < n && j < m && sim[i][j] >= minSim ? 1 - sim[i][j] : 2)
  const u = new Float64Array(N + 1), v = new Float64Array(N + 1), p = new Int32Array(N + 1), way = new Int32Array(N + 1)
  for (let i = 1; i <= N; i++) {
    p[0] = i
    let j0 = 0
    const minv = new Float64Array(N + 1).fill(Infinity)
    const used = new Uint8Array(N + 1)
    do {
      used[j0] = 1
      const i0 = p[j0]
      let delta = Infinity, j1 = 0
      for (let j = 1; j <= N; j++) {
        if (used[j]) continue
        const cur = cost(i0 - 1, j - 1) - u[i0] - v[j]
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0 }
        if (minv[j] < delta) { delta = minv[j]; j1 = j }
      }
      for (let j = 0; j <= N; j++) {
        if (used[j]) { u[p[j]] += delta; v[j] -= delta } else minv[j] -= delta
      }
      j0 = j1
    } while (p[j0] !== 0)
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1 } while (j0)
  }
  const out: [number, number, number][] = []
  for (let j = 1; j <= N; j++) {
    const i = p[j] - 1, jj = j - 1
    if (i < n && jj < m && sim[i][jj] >= minSim) out.push([i, jj, sim[i][jj]])
  }
  return out
}

export interface FaceEvidence {
  verdict: 'same' | 'different' | 'unknown'
  matched: number
  meanSim: number | null
  unmatched: number
  /** True when a crowd-sized share of unmatched faces was tolerated; the caller must then demand a strong scene match. */
  crowd?: boolean
  /** Crowd only: size of the largest clear unmatched face relative to the largest face of its photo (0..1). */
  unmatchedLead?: number
  /** Crowd-size photos only (≥ CROWD_FACES): strongly matched faces / significant faces of the smaller photo. */
  strongShare?: number
}

/**
 * Compares the people in two photos. Every significant face in one photo must reappear in the other
 * (same identity by embedding, or same position for a face that turned or blinked). At most one
 * unmatched face is tolerated, and only when it looks occluded/turned/cut off rather than a person
 * who joined or left. So a new person joining (TC4) or a different family with the same couple (TC3)
 * gives "different".
 */
export function compareFaces(A: FaceVec[] | null | undefined, B: FaceVec[] | null | undefined): FaceEvidence {
  const none: FaceEvidence = { verdict: 'unknown', matched: 0, meanSim: null, unmatched: 0 }
  if (!A || !B) return none // not analysed
  const sa = significant(A), sb = significant(B)
  if (sa.length === 0 && sb.length === 0) return none
  // Match every face of A against every face of B (not only significant ones): a face that is large in one frame may be smaller in the next.
  const sim = A.map((fa) => B.map((fb) => cosine(fa.emb, fb.emb)))
  const pairs = assign(sim, FACE_MATCH)
  const matchedA = new Set(pairs.map((p) => p[0])), matchedB = new Set(pairs.map((p) => p[1]))
  // Position fallback: unmatched faces at nearly the same place in both frames are the same person looking away/blinking.
  const looseA = A.map((_, i) => i).filter((i) => !matchedA.has(i))
  const looseB = B.map((_, j) => j).filter((j) => !matchedB.has(j))
  let posMatches = 0
  for (const i of looseA) {
    const fa = A[i]
    const j = looseB.find((jj) => {
      const fb = B[jj]
      const dx = (fa.x + fa.w / 2) - (fb.x + fb.w / 2), dy = (fa.y + fa.h / 2) - (fb.y + fb.h / 2)
      // Only for a face that looks turned/occluded/blinking and still weakly resembles the other: in posed shots
      // different people stand at the same spots, so position alone must never identify someone.
      return !matchedB.has(jj) && (weakFace(fa) || weakFace(fb)) && sim[i][jj] >= 0.1 && Math.hypot(dx, dy) < 0.6 * Math.max(fa.w, fb.w) && Math.abs(Math.log((fa.w * fa.h) / (fb.w * fb.h))) < 0.7
    })
    if (j != null) { matchedA.add(i); matchedB.add(j); posMatches++ }
  }
  const unmatchedSig = [...sa.filter((f) => !matchedA.has(A.indexOf(f))), ...sb.filter((f) => !matchedB.has(B.indexOf(f)))]
  const meanSim = pairs.length ? pairs.reduce((s, p) => s + p[2], 0) / pairs.length : null
  const matched = pairs.length + posMatches
  const people = Math.max(sa.length, sb.length)
  const strongShare = people >= CROWD_FACES ? pairs.filter((p) => p[2] >= CROWD_STRONG_SIM).length / Math.max(1, Math.min(sa.length, sb.length)) : undefined
  if (unmatchedSig.length === 0 && pairs.length > 0) return { verdict: 'same', matched, meanSim, unmatched: 0, strongShare }
  if (people >= CROWD_FACES) {
    // Crowds: people at the edges drift in and out of frame between burst shots. Tolerate a small share of
    // unmatched clear faces, as long as most significant faces are matched by identity.
    // Counted per frame: in each photo, at most 15% of clear faces may be missing from the other one.
    const strongA = sa.filter((f) => !matchedA.has(A.indexOf(f)) && !weakFace(f)).length
    const strongB = sb.filter((f) => !matchedB.has(B.indexOf(f)) && !weakFace(f)).length
    const strong = Math.max(strongA, strongB)
    const sigMatched = sa.filter((f) => matchedA.has(A.indexOf(f))).length
    if (strong <= Math.floor(CROWD_TOLERANCE * people) && pairs.length >= 0.6 * Math.min(sa.length, sb.length) && sigMatched >= 0.7 * sa.length) {
      const side = (f: FaceVec) => Math.sqrt(f.w * f.h)
      const maxA = Math.max(...A.map(side)), maxB = Math.max(...B.map(side))
      const lead = Math.max(0, ...sa.filter((f) => !matchedA.has(A.indexOf(f)) && !weakFace(f)).map((f) => side(f) / maxA),
        ...sb.filter((f) => !matchedB.has(B.indexOf(f)) && !weakFace(f)).map((f) => side(f) / maxB))
      return { verdict: 'same', matched, meanSim, unmatched: unmatchedSig.length, crowd: true, unmatchedLead: lead, strongShare }
    }
  }
  if (unmatchedSig.length === 1 && people >= 2 && pairs.length >= 1 && weakFace(unmatchedSig[0])) return { verdict: 'same', matched, meanSim, unmatched: 1 }
  if (pairs.length === 0 && posMatches === 0 && (sa.length === 0 || sb.length === 0) && people === 1) return { ...none, unmatched: 1 } // one person turned fully away: no evidence either way
  return { verdict: 'different', matched, meanSim, unmatched: unmatchedSig.length }
}

/**
 * Anonymous person clusters (leader clustering on normalised centroids, O(faces × people)).
 * Only significant-size faces are clustered; the rest stay unassigned. Returns cluster index per face or -1.
 * Phase 9: centroids live in one contiguous, growable matrix and the dot product is unrolled (≈4× faster than
 * one array per centroid); results are identical to the plain scan.
 */
export function clusterPeople(faces: { emb: Float32Array; sizePx: number; imageId?: number; score?: number; yaw?: number; roll?: number; eyeRatio?: number }[]): number[] {
  const out = new Array<number>(faces.length).fill(-1)
  const dim = faces[0]?.emb.length ?? 0
  if (!dim) return out
  let cap = 64, n = 0
  let cents = new Float32Array(cap * dim)
  let sums = new Float64Array(cap * dim)
  const photos: Set<number>[] = []
  const order = faces.map((_, i) => i).sort((a, b) => faces[b].sizePx - faces[a].sizePx || a - b) // big, clear faces seed clusters
  const d4 = dim - (dim % 4)
  for (const i of order) {
    const f = faces[i]
    if (f.sizePx < MIN_SIGNIFICANT_PX || !identifiable({ score: 1, ...f })) continue
    const e = f.emb
    let best = -1, bestSim = PERSON_CLUSTER
    for (let k = 0, o = 0; k < n; k++, o += dim) {
      let s0 = 0, s1 = 0, s2 = 0, s3 = 0, d = 0
      for (; d < d4; d += 4) { s0 += e[d] * cents[o + d]; s1 += e[d + 1] * cents[o + d + 1]; s2 += e[d + 2] * cents[o + d + 2]; s3 += e[d + 3] * cents[o + d + 3] }
      let s = s0 + s1 + s2 + s3
      for (; d < dim; d++) s += e[d] * cents[o + d]
      if (s >= bestSim && !(f.imageId != null && photos[k].has(f.imageId))) { bestSim = s; best = k } // one person appears at most once per photo
    }
    if (best < 0) {
      if (n === cap) {
        cap *= 2
        const c2 = new Float32Array(cap * dim); c2.set(cents); cents = c2
        const s2 = new Float64Array(cap * dim); s2.set(sums); sums = s2
      }
      best = n++
      cents.set(e, best * dim); sums.set(e, best * dim); photos.push(new Set())
    } else {
      const o = best * dim
      let nn = 0
      for (let d = 0; d < dim; d++) { sums[o + d] += e[d]; nn += sums[o + d] * sums[o + d] }
      nn = Math.sqrt(nn) || 1
      for (let d = 0; d < dim; d++) cents[o + d] = sums[o + d] / nn
    }
    if (f.imageId != null) photos[best].add(f.imageId)
    out[i] = best
  }
  return out
}

/**
 * Faces the clustering left out (profiles, downward glances, smaller faces), matched to the people the user has named,
 * with ArcFace embeddings. Measured on the user's wedding (2026-12-06): with this line on the person's centroid, 0.1% of
 * other people's faces pass; it added the bride to ~410 more photos and the groom to ~208, every checked crop correct.
 */
export const ATTACH_SIM = 0.43
/** The best person must beat the next one by this much, so look-alike relatives are left alone. */
export const ATTACH_MARGIN = 0.05
/** A person needs this many embedded faces for a reliable centroid. */
export const ATTACH_MIN_FACES = 3
/** Only faces at least this big are matched (the engine embeds no smaller ones). */
export const ATTACH_MIN_PX = 30

export interface NamedPerson { clusterId: number; label: string; faceCount: number; embs: Float32Array[] }
export interface LooseFace { id: number; imageId: number; sizePx: number; emb: Float32Array }

/**
 * Which of the bride and the groom each loose face is: faceId → clusterId. Each is one person however many clusters
 * carry the label (faces go to the largest one). The other named people are used only as competitors (a face must
 * beat them by ATTACH_MARGIN), never attached to: on the real wedding their clusters mix look-alike relatives and pulled
 * in wrong faces, while 50 of 50 checked bride/groom matches were right. A person appears at most once per photo
 * (`present`: photos where each cluster already appears). Pure.
 */
export function attachToPeople(people: NamedPerson[], faces: LooseFace[], present: Map<number, Set<number>>): Map<number, number> {
  const one = (l: string) => l === 'bride' || l === 'groom'
  const persons: { target: number; members: Set<number>; cent: Float32Array }[] = []
  const byKey = new Map<string, NamedPerson[]>()
  for (const p of people) { const k = one(p.label) ? p.label : `c${p.clusterId}`; (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(p) }
  const attachable: boolean[] = []
  for (const ps of byKey.values()) {
    const embs = ps.flatMap((p) => p.embs)
    if (embs.length < ATTACH_MIN_FACES) continue
    const dim = embs[0].length, c = new Float32Array(dim)
    for (const e of embs) for (let d = 0; d < dim; d++) c[d] += e[d]
    const n = Math.hypot(...c) || 1
    for (let d = 0; d < dim; d++) c[d] /= n
    persons.push({ target: ps.reduce((a, b) => (b.faceCount > a.faceCount ? b : a)).clusterId, members: new Set(ps.map((p) => p.clusterId)), cent: c })
    attachable.push(one(ps[0].label))
  }
  const cands: { face: LooseFace; person: number; sim: number }[] = []
  for (const f of faces) {
    if (f.sizePx < ATTACH_MIN_PX || !persons.length || f.emb.length !== persons[0].cent.length) continue
    let best = -1, bs = -1, second = -1
    persons.forEach((p, i) => { const s = cosine(f.emb, p.cent); if (s > bs) { second = bs; bs = s; best = i } else if (s > second) second = s })
    if (attachable[best] && bs >= ATTACH_SIM && bs - second >= ATTACH_MARGIN) cands.push({ face: f, person: best, sim: bs })
  }
  const out = new Map<number, number>()
  const seen = new Set<string>()
  for (const c of cands.sort((a, b) => b.sim - a.sim)) {
    const p = persons[c.person], key = `${c.face.imageId}:${c.person}`
    if (seen.has(key) || [...(present.get(c.face.imageId) ?? [])].some((cid) => p.members.has(cid))) continue
    seen.add(key)
    out.set(c.face.id, p.target)
  }
  return out
}
