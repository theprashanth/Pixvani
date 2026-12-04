/**
 * Duplicate & near-duplicate grouping (pure, deterministic, unit-tested).
 *
 * 1. Exact: identical SHA-256 (only hashed when file sizes collide).
 * 2. Identical: visually identical with different bytes (re-encode, metadata strip, resize):
 *    pHash ≤ 2, dHash ≤ 3 and mean 16×16 pixel difference ≤ 3.
 * 3. Similar: repeated shots of one setup. Candidate pairs come only from capture-time neighbours
 *    and pHash band collisions (never all-pairs). Clusters are built with a complete-linkage check
 *    (every member must be close to every other member) so loosely similar sequences cannot chain
 *    distinct setups together. Capture time is supporting evidence only.
 *
 * 4. Face- and scene-aware evidence (Phase 4, when a photo has been analysed): a pair is never linked
 *    when the people differ (face-set match, see faces.ts) or the scene embeddings say different
 *    moments. When the same people are present and the scene matches strongly, a larger pHash
 *    distance is accepted, so a drifting burst is not split. The same checks apply inside the
 *    complete-linkage step, so groups cannot chain across families or moments.
 */
import { compareFaces, cosine, significant, SCENE_MIN, SCENE_STRONG, CROWD_LEAD_UNCERTAIN, CROWD_STRONG_SHARE, type FaceEvidence, type FaceVec } from './faces'

export interface DupItem {
  id: number
  sha256: string | null
  phash: bigint
  dhash: bigint
  sig: Uint8Array | null
  captureMs: number | null
  orderKey: string
  pixels: number
  sizeBytes: number
  /** Phase 4: detected faces, or null/undefined when the photo has not been face-analysed. */
  faces?: FaceVec[] | null
  /** Phase 4: DINOv2 scene embedding (L2-normalised), or null when not analysed. */
  embedding?: Float32Array | null
}

export type Sensitivity = 'conservative' | 'balanced' | 'aggressive'
export const SIMILAR_THRESHOLD: Record<Sensitivity, number> = { conservative: 8, balanced: 10, aggressive: 12 }

export interface DupMember { id: number; phashDistance: number; exactOf: number | null }
export interface DupGroup {
  kind: 'exact' | 'identical' | 'similar'
  representativeId: number
  members: DupMember[]
  confidence: number
  label: 'high' | 'medium' | 'low'
  needsReview: boolean
  metrics: { maxPhashDistance: number; timeSpanSec: number | null; size: number; faceAware?: boolean; people?: number; minSceneSim?: number | null; faceUncertain?: boolean; sequence?: boolean }
}

/** Extra pHash distance accepted when the same people are in a strongly matching scene. */
const FACE_SCENE_RELAX = 6

interface PairEvidence { faces: FaceEvidence; scene: number | null; relax: number; blocked: boolean }
const evCache = new WeakMap<DupItem, Map<number, PairEvidence>>()
/** Face/scene evidence for a pair (cached). `blocked` = must never share a group. */
/** Frames this close together are one burst: crowd faces may move/turn, so weak matches are expected. */
const CROWD_BURST_MS = 10_000

export function pairEvidence(a: DupItem, b: DupItem): PairEvidence {
  const [x, y] = a.id < b.id ? [a, b] : [b, a]
  let m = evCache.get(x)
  if (!m) { m = new Map(); evCache.set(x, m) }
  const hit = m.get(y.id)
  if (hit) return hit
  const faces = compareFaces(x.faces, y.faces)
  const scene = x.embedding && y.embedding ? cosine(x.embedding, y.embedding) : null
  const farApart = x.captureMs != null && y.captureMs != null && Math.abs(x.captureMs - y.captureMs) > 30 * 60_000
  const blocked = faces.verdict === 'different' || (scene != null && scene < SCENE_MIN) || (farApart && scene != null && scene < SCENE_STRONG)
    || (!!faces.crowd && (scene == null || scene < SCENE_STRONG)) // crowd tolerance only for the same scene
    // ...and, outside a burst, only when most faces match confidently: in wide stage group photos many small faces of
    // different guests clear the plain match threshold, so new guests with the couple would otherwise join one group.
    || (faces.verdict === 'same' && (faces.strongShare ?? 1) < CROWD_STRONG_SHARE && !(x.captureMs != null && y.captureMs != null && Math.abs(x.captureMs - y.captureMs) <= CROWD_BURST_MS))
  const relax = !blocked && faces.verdict === 'same' && scene != null && scene >= SCENE_STRONG ? FACE_SCENE_RELAX : 0
  const ev = { faces, scene, relax, blocked }
  m.set(y.id, ev)
  return ev
}

function popcount32(x: number): number {
  x -= (x >>> 1) & 0x55555555
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333)
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}
export function hamming(a: bigint, b: bigint): number {
  const x = a ^ b
  return popcount32(Number(x & 0xffffffffn)) + popcount32(Number((x >> 32n) & 0xffffffffn))
}

/** Hash split into 32-bit halves, cached per item: BigInt arithmetic is far too slow for inner loops. */
const halves = new WeakMap<DupItem, [number, number, number, number]>()
function hv(it: DupItem): [number, number, number, number] {
  let h = halves.get(it)
  if (!h) {
    h = [Number(it.phash & 0xffffffffn), Number(it.phash >> 32n), Number(it.dhash & 0xffffffffn), Number(it.dhash >> 32n)]
    halves.set(it, h)
  }
  return h
}
const pd = (a: DupItem, b: DupItem) => { const x = hv(a), y = hv(b); return popcount32(x[0] ^ y[0]) + popcount32(x[1] ^ y[1]) }
const dd = (a: DupItem, b: DupItem) => { const x = hv(a), y = hv(b); return popcount32(x[2] ^ y[2]) + popcount32(x[3] ^ y[3]) }

/**
 * Two separate camera frames (a burst), not one picture saved twice: same folder, same file-name prefix with a
 * different frame number, captured within a few seconds. Such frames look pixel-identical at fingerprint
 * resolution but are different shots, so they belong in a similar-shot group (pick the best), not "identical".
 */
export function distinctFrames(a: DupItem, b: DupItem): boolean {
  if (a.captureMs == null || b.captureMs == null || Math.abs(a.captureMs - b.captureMs) > 5000) return false
  const parse = (k: string) => { const m = /^(.*\/)?([^/]*?)(\d+)(\.[^./]+)$/.exec(k); return m ? { dir: m[1] ?? '', pre: m[2].toLowerCase(), n: Number(m[3]) } : null }
  const x = parse(a.orderKey), y = parse(b.orderKey)
  return !!x && !!y && x.dir === y.dir && x.pre === y.pre && x.n !== y.n
}

function sigMad(a: Uint8Array | null, b: Uint8Array | null): number {
  if (!a || !b || a.length !== b.length) return Infinity
  let s = 0
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i])
  return s / a.length
}

class UnionFind {
  private p = new Map<number, number>()
  find(x: number): number {
    let r = this.p.get(x) ?? x
    if (r !== x) { r = this.find(r); this.p.set(x, r) }
    return r
  }
  union(a: number, b: number) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.p.set(Math.max(ra, rb), Math.min(ra, rb)) }
}

/** Kept copy among byte-identical files: earliest capture, then shortest/lexicographically first path. */
function pickExactRep(items: DupItem[]): DupItem {
  return [...items].sort((a, b) => (a.captureMs ?? Infinity) - (b.captureMs ?? Infinity) || a.orderKey.length - b.orderKey.length || a.orderKey.localeCompare(b.orderKey) || a.id - b.id)[0]
}
/** Kept copy among visually identical files: highest resolution, then largest file (least compressed). */
function pickIdenticalRep(items: DupItem[]): DupItem {
  return [...items].sort((a, b) => b.pixels - a.pixels || b.sizeBytes - a.sizeBytes || a.orderKey.localeCompare(b.orderKey) || a.id - b.id)[0]
}

/** Multi-index hashing: with k bands, any pair within Hamming distance < k shares at least one band exactly. */
function bandCandidates(items: DupItem[], widths: number[], add: (a: DupItem, b: DupItem) => void) {
  let shift = 0
  for (const width of widths) {
    const mask = (1n << BigInt(width)) - 1n
    const sh = BigInt(shift)
    shift += width
    const buckets = new Map<bigint, DupItem[]>()
    for (const it of items) {
      const key = (it.phash >> sh) & mask
      const list = buckets.get(key)
      if (list) list.push(it)
      else buckets.set(key, [it])
    }
    for (const list of buckets.values()) {
      if (list.length < 2 || list.length > 400) continue // huge buckets = flat/low-detail images; rely on time neighbours
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) add(list[i], list[j])
    }
  }
}

export function findDuplicateGroups(all: DupItem[], sensitivity: Sensitivity = 'balanced'): DupGroup[] {
  const byId = new Map(all.map((i) => [i.id, i]))
  const groups: DupGroup[] = []

  // 1. Exact duplicates
  const bySha = new Map<string, DupItem[]>()
  for (const it of all) if (it.sha256) (bySha.get(it.sha256) ?? bySha.set(it.sha256, []).get(it.sha256)!).push(it)
  const copiesOf = new Map<number, { id: number; exactOf: number }[]>() // rep id → absorbed copies
  const absorbed = new Set<number>()
  const exactRepOf = new Map<number, 'exact' | 'identical'>()
  for (const list of bySha.values()) {
    if (list.length < 2) continue
    const rep = pickExactRep(list)
    copiesOf.set(rep.id, list.filter((x) => x.id !== rep.id).map((x) => ({ id: x.id, exactOf: rep.id })))
    for (const x of list) if (x.id !== rep.id) absorbed.add(x.id)
    exactRepOf.set(rep.id, 'exact')
  }

  // 2. Visually identical (different bytes)
  let pool = all.filter((i) => !absorbed.has(i.id))
  // Candidate components via union-find, then complete linkage: every pair in a set must be identical, so no chaining.
  const isIdentical = (a: DupItem, b: DupItem) => pd(a, b) <= 2 && dd(a, b) <= 3 && sigMad(a.sig, b.sig) <= 3 && !distinctFrames(a, b)
  const uf = new UnionFind()
  bandCandidates(pool, [16, 16, 16, 16], (a, b) => { if (isIdentical(a, b)) uf.union(a.id, b.id) })
  const comps = new Map<number, DupItem[]>()
  for (const it of pool) (comps.get(uf.find(it.id)) ?? comps.set(uf.find(it.id), []).get(uf.find(it.id))!).push(it)
  const idSets: DupItem[][] = []
  for (const comp of comps.values()) {
    if (comp.length < 2) continue
    const local: DupItem[][] = []
    for (const it of comp.sort((x, y) => y.pixels - x.pixels || x.id - y.id)) {
      const home = local.find((c) => c.every((m) => isIdentical(m, it)))
      if (home) home.push(it)
      else local.push([it])
    }
    idSets.push(...local)
  }
  for (const list of idSets) {
    if (list.length < 2) continue
    const rep = pickIdenticalRep(list)
    const merged: { id: number; exactOf: number }[] = []
    for (const x of list) {
      if (x.id === rep.id) continue
      merged.push({ id: x.id, exactOf: rep.id }, ...(copiesOf.get(x.id) ?? []).map((c) => ({ id: c.id, exactOf: rep.id })))
      copiesOf.delete(x.id)
      absorbed.add(x.id)
    }
    copiesOf.set(rep.id, [...(copiesOf.get(rep.id) ?? []), ...merged])
    exactRepOf.set(rep.id, 'identical')
  }

  // 3. Similar setups among the remaining representatives
  pool = all.filter((i) => !absorbed.has(i.id))
  const T = SIMILAR_THRESHOLD[sensitivity]
  const tComplete = T + 2
  const edges = new Map<number, Set<number>>()
  // Pairs may be considered more than once (time window + bands); edges are sets, so that is harmless and cheaper than tracking.
  const consider = (a: DupItem, b: DupItem) => {
    const d = pd(a, b)
    let limit = T
    if (a.captureMs != null && b.captureMs != null && Math.abs(a.captureMs - b.captureMs) > 30 * 60_000) limit = T - 4 // far apart in time: demand more visual evidence
    if (d > limit + FACE_SCENE_RELAX) return
    const ev = pairEvidence(a, b)
    if (ev.blocked) return
    limit += ev.relax
    if (d > limit || dd(a, b) > limit + 4) return
    ;(edges.get(a.id) ?? edges.set(a.id, new Set()).get(a.id)!).add(b.id)
    ;(edges.get(b.id) ?? edges.set(b.id, new Set()).get(b.id)!).add(a.id)
  }
  const timed = pool.filter((i) => i.captureMs != null).sort((a, b) => a.captureMs! - b.captureMs! || a.id - b.id)
  for (let i = 0; i < timed.length; i++) {
    for (let j = i + 1; j < Math.min(timed.length, i + 40); j++) {
      if (timed[j].captureMs! - timed[i].captureMs! > 10 * 60_000) break
      consider(timed[i], timed[j])
    }
  }
  const ordered = [...pool].sort((a, b) => a.orderKey.localeCompare(b.orderKey))
  for (let i = 0; i < ordered.length; i++) for (let j = i + 1; j < Math.min(ordered.length, i + 20); j++) consider(ordered[i], ordered[j])
  bandCandidates(pool, [11, 11, 11, 11, 10, 10], consider) // finds every pair with distance ≤ 5 regardless of time

  const order = (a: DupItem, b: DupItem) => (a.captureMs ?? Infinity) - (b.captureMs ?? Infinity) || a.orderKey.localeCompare(b.orderKey) || a.id - b.id
  const seen = new Set<number>()
  const clusters: DupItem[][] = []
  for (const start of pool) {
    if (seen.has(start.id) || !edges.has(start.id)) continue
    // connected component
    const comp: DupItem[] = []
    const stack = [start.id]
    seen.add(start.id)
    while (stack.length) {
      const id = stack.pop()!
      comp.push(byId.get(id)!)
      for (const n of edges.get(id) ?? []) if (!seen.has(n)) { seen.add(n); stack.push(n) }
    }
    // complete-linkage split (anti-chaining)
    const local: DupItem[][] = []
    for (const it of comp.sort(order)) {
      const home = local.find((c) => c.some((m) => edges.get(m.id)?.has(it.id)) && c.every((m) => { const ev = pairEvidence(m, it); return !ev.blocked && pd(m, it) <= tComplete + ev.relax }))
      if (home) home.push(it)
      else local.push([it])
    }
    clusters.push(...local.filter((c) => c.length > 1))
  }

  const usedAsSimilar = new Set<number>()
  const sequences = mergeMoments(clusters, pool.filter((x) => !clusters.some((c) => c.includes(x))), tComplete)
  for (const { c, sequence } of sequences) {
    let maxPd = 0
    for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) maxPd = Math.max(maxPd, pd(c[i], c[j]))
    const times = c.map((x) => x.captureMs).filter((t): t is number => t != null)
    const span = times.length === c.length ? (Math.max(...times) - Math.min(...times)) / 1000 : null
    // medoid as preview representative (Phase 5/6 replace this with a quality-based best pick)
    const rep = c.reduce((best, x) => {
      const s = c.reduce((t, y) => t + pd(x, y), 0)
      return s < best.s ? { x, s } : best
    }, { x: c[0], s: Infinity }).x
    let minScene: number | null = null
    let faceAware = true, faceUncertain = false
    for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) {
      const ev = pairEvidence(c[i], c[j])
      if (ev.scene != null) minScene = minScene == null ? ev.scene : Math.min(minScene, ev.scene)
      if (ev.faces.verdict !== 'same') faceAware = false
      // Uncertain only when evidence is genuinely missing or a crowd tolerance was needed; a single
      // turned/occluded main face (already tolerated as weak) is normal in a burst.
      if ((ev.faces.crowd && (ev.faces.unmatchedLead ?? 1) >= CROWD_LEAD_UNCERTAIN) || (ev.faces.verdict === 'unknown' && (significant(c[i].faces ?? []).length || significant(c[j].faces ?? []).length))) faceUncertain = true
    }
    const analysed = c.every((x) => x.faces != null)
    let conf = 1 - maxPd / (tComplete + 1)
    if (analysed && faceAware && minScene != null && minScene >= SCENE_STRONG) conf = Math.max(conf, 0.75) // same people, same scene
    if (faceUncertain) conf -= 0.2
    if (span != null && span > 15 * 60) conf -= 0.25
    if (span == null) conf -= 0.1
    if (c.length > 40) conf -= 0.2
    conf = Math.max(0.05, Math.min(0.99, conf))
    const label = conf >= 0.6 ? 'high' : conf >= 0.4 ? 'medium' : 'low'
    const members: DupMember[] = []
    for (const x of c) {
      usedAsSimilar.add(x.id)
      members.push({ id: x.id, phashDistance: pd(x, rep), exactOf: null })
      for (const cp of copiesOf.get(x.id) ?? []) members.push({ id: cp.id, phashDistance: hamming(byId.get(cp.id)!.phash, rep.phash), exactOf: cp.exactOf })
    }
    groups.push({ kind: 'similar', representativeId: rep.id, members, confidence: conf, label, needsReview: label !== 'high', metrics: { maxPhashDistance: maxPd, timeSpanSec: span, size: members.length, sequence, faceAware: analysed && faceAware, people: analysed ? Math.max(...c.map((x) => x.faces!.length)) : undefined, minSceneSim: minScene, faceUncertain } })
  }

  // Exact / identical groups whose representative did not join a similar group
  for (const [repId, copies] of copiesOf) {
    if (usedAsSimilar.has(repId) || copies.length === 0) continue
    const kind = exactRepOf.get(repId) === 'exact' && copies.every((c) => byId.get(c.id)!.sha256 === byId.get(repId)!.sha256) ? 'exact' : 'identical'
    const rep = byId.get(repId)!
    const members: DupMember[] = [{ id: repId, phashDistance: 0, exactOf: null }, ...copies.map((c) => ({ id: c.id, phashDistance: hamming(byId.get(c.id)!.phash, rep.phash), exactOf: c.exactOf }))]
    groups.push({ kind, representativeId: repId, members, confidence: kind === 'exact' ? 1 : 0.95, label: 'high', needsReview: false, metrics: { maxPhashDistance: Math.max(...members.map((m) => m.phashDistance)), timeSpanSec: null, size: members.length } })
  }
  return groups
}

/** A moment sequence ends after this pause between consecutive shots… */
export const MOMENT_GAP_MS = 90_000
/** …and never spans more than this, so a whole ritual cannot collapse into one huge group. */
export const MOMENT_MAX_SPAN_MS = 5 * 60_000

/**
 * Joins consecutive similar-shot clusters (and ungrouped photos between them) into one "moment": the same main
 * people in the same scene, shot without a long pause. Every photo of the result must be compatible with every
 * other one (complete linkage): no face-set conflict, strong scene similarity, and, for photos without faces,
 * a bounded pHash distance. A new main person, a different scene/angle, a pause > 90 s or a span > 5 min ends it.
 */
function mergeMoments(clusters: DupItem[][], singles: DupItem[], tComplete: number): { c: DupItem[]; sequence: boolean }[] {
  const t = (x: DupItem) => x.captureMs!
  // A pause ends a moment everywhere: first cut existing clusters at gaps longer than MOMENT_GAP_MS.
  const pieces: DupItem[][] = []
  for (const c of clusters.filter((c) => c.every((x) => x.captureMs != null))) {
    let cur: DupItem[] = []
    for (const x of [...c].sort((a, b) => t(a) - t(b) || a.id - b.id)) {
      if (cur.length && t(x) - t(cur[cur.length - 1]) > MOMENT_GAP_MS) { pieces.push(cur); cur = [] }
      cur.push(x)
    }
    pieces.push(cur)
  }
  const timed = [...pieces, ...singles.filter((x) => x.captureMs != null).map((x) => [x])]
    .sort((a, b) => t(a[0]) - t(b[0]) || a[0].id - b[0].id)
  const untimed = clusters.filter((c) => !c.every((x) => x.captureMs != null))
  const compatible = (x: DupItem, y: DupItem) => {
    const ev = pairEvidence(x, y)
    if (ev.blocked || ev.faces.verdict === 'different' || ev.scene == null || ev.scene < SCENE_STRONG) return false
    if (ev.faces.verdict === 'same') return true
    const anyFaces = significant(x.faces ?? []).length > 0 || significant(y.faces ?? []).length > 0
    return !anyFaces && pd(x, y) <= tComplete // venue/detail shots: scene and hash must both agree
  }
  const out: { c: DupItem[]; parts: number }[] = []
  // Photographers alternate angles (close-up, wide, close-up…), so a burst may continue any moment that is still
  // open (last shot ≤ MOMENT_GAP_MS ago), not only the most recent one. The most recently active match wins.
  for (const next of timed) {
    let home: { c: DupItem[]; parts: number } | undefined
    for (let k = out.length - 1; k >= 0 && k >= out.length - 12; k--) {
      const cur = out[k]
      const end = Math.max(...cur.c.map(t)), start = Math.min(...cur.c.map(t))
      const gap = t(next[0]) - end
      if (gap > MOMENT_GAP_MS || t(next[next.length - 1]) - start > MOMENT_MAX_SPAN_MS) continue
      if (cur.c.every((x) => next.every((y) => compatible(x, y)))) { home = cur; break }
    }
    if (home) { home.c.push(...next); home.parts++ }
    else out.push({ c: [...next], parts: 1 })
  }
  return [...out.filter((o) => o.c.length > 1).map((o) => ({ c: o.c, sequence: o.parts > 1 })), ...untimed.map((c) => ({ c, sequence: false }))]
}
