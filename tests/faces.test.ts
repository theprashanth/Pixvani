import { describe, expect, it } from 'vitest'
import { findDuplicateGroups, type DupItem } from '../apps/desktop/electron/analysis/duplicates'
import { assign, clusterPeople, compareFaces, CROWD_LEAD_UNCERTAIN, type FaceVec } from '../apps/desktop/electron/analysis/faces'

/*
 * Face embeddings here are synthetic but calibrated to the SFace measurements in AI_MODELS.md:
 * two shots of the same person have cosine ≈ 0.55 (measured mean 0.54), different people ≈ 0.0 ± 0.09
 * (measured mean 0.07). No real faces or photos are stored in the repository.
 */
const rnd = (seed: number) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r())
const norm = (v: Float32Array) => { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n); return v.map((x) => x / n) }
const randUnit = (r: () => number, d: number) => norm(Float32Array.from({ length: d }, () => gauss(r)))
function shot(base: Float32Array, r: () => number, k = 0.91): Float32Array {
  const n = randUnit(r, base.length)
  return norm(base.map((x, i) => x + k * n[i]))
}

let seed = 1
const r = rnd(42)
const person = () => randUnit(rnd(seed++ * 7919), 128)
const scene = () => randUnit(rnd(seed++ * 104729), 384)
function face(p: Float32Array, slot: number, extra: Partial<FaceVec> = {}): FaceVec {
  return { emb: shot(p, r), x: 0.1 + slot * 0.15, y: 0.3, w: 0.06, h: 0.09, sizePx: 90, score: 0.92, yaw: 0, ...extra }
}
const sceneShot = (s: Float32Array) => shot(s, r, 0.25) // ≈0.94 between frames of one scene (measured near-dup 5th pct 0.89)

let id = 1
const randHash = (s: number) => { const g = rnd(s); let v = 0n; for (let i = 0; i < 4; i++) v = (v << 16n) | BigInt(Math.floor(g() * 65536)); return v }
const flip = (h: bigint, bits: number[]) => bits.reduce((x, b) => x ^ (1n << BigInt(b)), h)
function photo(phash: bigint, t: number, faces: FaceVec[] | null, emb: Float32Array | null): DupItem {
  const i = id++
  return { id: i, sha256: null, phash, dhash: phash, sig: new Uint8Array(256).fill(40 + (i % 20) * 8), captureMs: t, orderKey: `IMG_${String(i).padStart(5, '0')}.JPG`, pixels: 24e6, sizeBytes: 8e6, faces, embedding: emb }
}
const groupsOf = (gs: ReturnType<typeof findDuplicateGroups>, items: DupItem[][]) =>
  gs.filter((g) => g.kind === 'similar').map((g) => items.map((set) => g.members.filter((m) => set.some((x) => x.id === m.id)).length))

const t0 = Date.UTC(2025, 0, 24, 18)
const ceremonyScene = scene()
const receptionScene = scene()

describe('face-set matching', () => {
  it('Hungarian assignment finds the best one-to-one pairing', () => {
    const pairs = assign([[0.9, 0.8], [0.85, 0.1]], 0.3)
    expect(pairs.sort((a, b) => a[0] - b[0]).map((p) => [p[0], p[1]])).toEqual([[0, 1], [1, 0]])
  })

  it('same people re-shot → same; one extra clear face → different; one occluded face → still same', () => {
    const P = [person(), person(), person()]
    const a = P.map((p, i) => face(p, i))
    expect(compareFaces(a, P.map((p, i) => face(p, i))).verdict).toBe('same')
    expect(compareFaces(a, [...P.map((p, i) => face(p, i)), face(person(), 3)]).verdict).toBe('different')
    expect(compareFaces(a, [...P.map((p, i) => face(p, i)), face(person(), 3, { score: 0.62 })]).verdict).toBe('same')
    expect(compareFaces(a, [face(P[0], 0), face(P[1], 1)]).verdict).toBe('different') // someone left, clearly
    // Same spot, a different person standing there: never matched by position alone
    expect(compareFaces(a, [face(P[0], 0), face(P[1], 1), face(person(), 2)]).verdict).toBe('different')
    // Same spot, the same person turned away (low similarity, strong yaw): matched by position
    const turned = { ...face(P[2], 2, { yaw: 0.8 }), emb: norm(P[2].map((x, i) => x + 2.2 * randUnit(rnd(5), 128)[i])) }
    expect(compareFaces(a, [face(P[0], 0), face(P[1], 1), turned]).verdict).toBe('same')
  })

  it('tiny background faces do not decide grouping', () => {
    const P = [person(), person()]
    const bg = face(person(), 5, { sizePx: 14, w: 0.01, h: 0.015 })
    expect(compareFaces(P.map((p, i) => face(p, i)), [...P.map((p, i) => face(p, i)), bg]).verdict).toBe('same')
  })

  it('profiles and tilted faces are not clustered; one person appears once per photo', () => {
    const P = person()
    const c = clusterPeople([
      { emb: shot(P, r), sizePx: 80, imageId: 1 }, { emb: shot(P, r), sizePx: 80, imageId: 2 },
      { emb: shot(P, r), sizePx: 80, imageId: 3, eyeRatio: 0.1 }, // profile
      { emb: shot(P, r), sizePx: 80, imageId: 4, roll: 60 }, // strongly tilted
      { emb: shot(P, r), sizePx: 79, imageId: 1 } // same person twice in photo 1: cannot both be them
    ])
    expect(c[0]).toBe(c[1])
    expect(c[2]).toBe(-1)
    expect(c[3]).toBe(-1)
    expect(c[4]).not.toBe(c[0])
  })

  it('crowds tolerate a few people drifting out of frame, but not a different crowd', () => {
    const crowd = Array.from({ length: 20 }, () => person())
    const a = crowd.map((p, i) => face(p, i % 6, { y: 0.1 + Math.floor(i / 6) * 0.2 }))
    const b = crowd.slice(0, 18).map((p, i) => face(p, i % 6, { y: 0.1 + Math.floor(i / 6) * 0.2 }))
    const withNew = [...b, face(person(), 3, { y: 0.85 }), face(person(), 4, { y: 0.85 })]
    const ev = compareFaces(a, withNew)
    expect(ev.verdict).toBe('same')
    expect(ev.crowd).toBe(true)
    const other = Array.from({ length: 20 }, (_, i) => face(person(), i % 6, { y: 0.1 + Math.floor(i / 6) * 0.2 }))
    expect(compareFaces(a, other).verdict).toBe('different')
    // Small groups stay strict (TC4 still holds below the crowd size)
    const small = crowd.slice(0, 5)
    expect(compareFaces(small.map((p, i) => face(p, i)), [...small.map((p, i) => face(p, i)), face(person(), 5)]).verdict).toBe('different')
  })

  it('reports how big the tolerated unmatched crowd faces are, so only a changed main person is uncertain', () => {
    const crowd = Array.from({ length: 20 }, () => person())
    const a = crowd.map((p, i) => face(p, i % 6, { y: 0.1 + Math.floor(i / 6) * 0.2 }))
    const b = crowd.slice(0, 18).map((p, i) => face(p, i % 6, { y: 0.1 + Math.floor(i / 6) * 0.2 }))
    // Two new guests at mid size (≈0.67 of the largest face): background drift, not uncertain.
    const same = crowd.map((p, i) => face(p, i % 6, { y: 0.1 + Math.floor(i / 6) * 0.2 }))
    const mid = compareFaces(a, [...same, face(person(), 3, { y: 0.85, w: 0.04, h: 0.06, sizePx: 60 }), face(person(), 4, { y: 0.85, w: 0.04, h: 0.06, sizePx: 60 })])
    expect(mid.crowd).toBe(true)
    expect(mid.unmatchedLead).toBeGreaterThan(0.5)
    expect(mid.unmatchedLead).toBeLessThan(CROWD_LEAD_UNCERTAIN)
    // New people as big as the largest face: a main person may have changed.
    const big = compareFaces(a, [...b, face(person(), 3, { y: 0.85 }), face(person(), 4, { y: 0.85 })])
    expect(big.crowd).toBe(true)
    expect(big.unmatchedLead).toBeGreaterThanOrEqual(CROWD_LEAD_UNCERTAIN)
  })

  it('clusters people anonymously without merging different people', () => {
    const P = [person(), person(), person(), person()]
    const fs = P.flatMap((p) => Array.from({ length: 6 }, () => ({ emb: shot(p, r), sizePx: 80 })))
    const c = clusterPeople(fs)
    for (let k = 0; k < 4; k++) expect(new Set(c.slice(k * 6, k * 6 + 6)).size).toBe(1)
    expect(new Set(c).size).toBe(4)
  })
})

describe('Phase 4 grouping', () => {
  it('TC3: different families against the same backdrop with the same couple stay separate', () => {
    const bride = person(), groom = person()
    const famA = [person(), person(), person()], famB = [person(), person(), person()]
    const backdrop = randHash(500), sc = scene()
    const mk = (fam: Float32Array[], start: number, n: number) => Array.from({ length: n }, (_, i) =>
      photo(flip(backdrop, [i % 5, 30 + (i % 3)]), start + i * 3000, [face(bride, 0), face(groom, 1), ...fam.map((p, j) => face(p, j + 2))], sceneShot(sc)))
    const A = mk(famA, t0, 6), B = mk(famB, t0 + 60_000, 6)
    const g = findDuplicateGroups([...A, ...B])
    expect(groupsOf(g, [A, B]).sort()).toEqual([[0, 6], [6, 0]])
    // Without face data (Phase 3 behaviour) the two families would be merged by hashes alone:
    const strip = (x: DupItem) => ({ ...x, faces: undefined, embedding: undefined })
    expect(groupsOf(findDuplicateGroups([...A, ...B].map(strip)), [A, B])).toEqual([[6, 6]])
  })

  it('TC4: a person joining the frame starts a new group', () => {
    const P = [person(), person(), person()], newcomer = person()
    const h = randHash(600), sc = scene()
    const before = Array.from({ length: 5 }, (_, i) => photo(flip(h, [i]), t0 + i * 2000, P.map((p, j) => face(p, j)), sceneShot(sc)))
    const after = Array.from({ length: 5 }, (_, i) => photo(flip(h, [i + 10]), t0 + 20_000 + i * 2000, [...P.map((p, j) => face(p, j)), face(newcomer, 3)], sceneShot(sc)))
    expect(groupsOf(findDuplicateGroups([...before, ...after]), [before, after]).sort()).toEqual([[0, 5], [5, 0]])
  })

  it('TC6: the same people at a different moment (different scene) stay separate', () => {
    const P = [person(), person()]
    const h = randHash(700)
    const ceremony = Array.from({ length: 4 }, (_, i) => photo(flip(h, [i]), t0 + i * 2000, P.map((p, j) => face(p, j)), sceneShot(ceremonyScene)))
    const reception = Array.from({ length: 4 }, (_, i) => photo(flip(h, [i + 20]), t0 + 4 * 60_000 + i * 2000, P.map((p, j) => face(p, j)), sceneShot(receptionScene)))
    expect(groupsOf(findDuplicateGroups([...ceremony, ...reception]), [ceremony, reception]).sort()).toEqual([[0, 4], [4, 0]])
  })

  it('keeps a drifting burst of the same people together (fixes the Phase 3 split)', () => {
    const P = [person(), person()], sc = scene()
    let h = randHash(800)
    const burst: DupItem[] = []
    for (let i = 0; i < 8; i++) { burst.push(photo(h, t0 + i * 1500, P.map((p, j) => face(p, j)), sceneShot(sc))); h = flip(h, [i * 3 % 64, (i * 3 + 1) % 64]) }
    const g = findDuplicateGroups(burst).filter((x) => x.kind === 'similar')
    expect(g).toHaveLength(1)
    expect(g[0].members).toHaveLength(8)
    expect(g[0].metrics.faceAware).toBe(true)
    expect(g[0].label).toBe('high')
    // Phase 3 (hashes only) splits it:
    expect(findDuplicateGroups(burst.map((x) => ({ ...x, faces: undefined, embedding: undefined }))).some((x) => x.members.length === 8)).toBe(false)
  })

  it('does not chain everything containing the bride and groom', () => {
    const bride = person(), groom = person(), h = randHash(900), sc = scene()
    const sets = Array.from({ length: 4 }, (_, k) => {
      const guests = [person(), person()]
      return Array.from({ length: 3 }, (_, i) => photo(flip(h, [k * 4 + i]), t0 + k * 30_000 + i * 2000, [face(bride, 0), face(groom, 1), ...guests.map((p, j) => face(p, j + 2))], sceneShot(sc)))
    })
    const g = findDuplicateGroups(sets.flat()).filter((x) => x.kind === 'similar')
    expect(g).toHaveLength(4)
    expect(g.every((x) => x.members.length === 3)).toBe(true)
  })

  it('keeps stage group photos with different guests apart, even when small faces look alike', () => {
    // Wide stage shots: the couple and family recur (tight burst matches ≈0.95), the guests change. Small faces of
    // different guests still clear the plain match threshold (≈0.4), which used to merge every stage group.
    const family = Array.from({ length: 6 }, () => person()), h = randHash(1300), sc = scene()
    const guests1 = Array.from({ length: 14 }, () => person())
    const guests2 = guests1.map((g) => shot(g, r, 2.2)) // look-alikes, not the same people
    const tight = (p: Float32Array) => shot(p, r, 0.3)
    const stage = (people: Float32Array[], t: number, bits: number[]) =>
      photo(flip(h, bits), t, people.map((p, i) => face(p, i % 10, { y: 0.4 + Math.floor(i / 10) * 0.12, w: 0.03, h: 0.045, sizePx: 40, emb: tight(p) })), sceneShot(sc))
    const set1 = [stage([...family, ...guests1], t0, [1]), stage([...family, ...guests1], t0 + 2000, [2])]
    const set2 = [stage([...family, ...guests2], t0 + 40_000, [3]), stage([...family, ...guests2], t0 + 42_000, [4])]
    const g = findDuplicateGroups([...set1, ...set2]).filter((x) => x.kind === 'similar')
    expect(g.map((x) => x.members.length)).toEqual([2, 2])
    // The same guests 40 s later are still one group.
    const again = [stage([...family, ...guests1], t0 + 40_000, [3]), stage([...family, ...guests1], t0 + 42_000, [4])]
    expect(findDuplicateGroups([...set1, ...again]).filter((x) => x.kind === 'similar').map((x) => x.members.length)).toEqual([4])
  })

  it('a crowd burst groups only when the scene also matches strongly', () => {
    const crowd = Array.from({ length: 20 }, () => person()), h = randHash(1100), sc = scene()
    const frame = (n: number, emb: Float32Array, t: number, bits: number[]) => photo(flip(h, bits), t, crowd.slice(0, n).map((p, i) => face(p, i % 6, { y: 0.1 + Math.floor(i / 6) * 0.2 })), emb)
    const burst = [frame(20, sceneShot(sc), t0, [1]), frame(18, sceneShot(sc), t0 + 1500, [2, 3]), frame(19, sceneShot(sc), t0 + 3000, [4])]
    expect(findDuplicateGroups(burst).filter((x) => x.kind === 'similar').map((g) => g.members.length)).toEqual([3])
    const weakScene = norm(sc.map((x, i) => x + 1.0 * randUnit(rnd(77), 384)[i])) // ≈0.7 cosine: same place, different moment
    const mixed = [frame(20, sceneShot(sc), t0, [1]), frame(18, weakScene, t0 + 1500, [2, 3])]
    expect(findDuplicateGroups(mixed).filter((x) => x.kind === 'similar')).toHaveLength(0)
  })

  it('a ritual shot as several short bursts becomes one moment; a new main person or a long pause ends it', () => {
    const P = [person(), person(), person()], sc = scene()
    const bg = () => face(person(), 5, { w: 0.02, h: 0.03, sizePx: 30 }) // a guest passing in the background
    let h = randHash(1200)
    const shots: DupItem[] = []
    for (let i = 0; i < 12; i++) { // 12 frames over ~2 minutes, pHash drifting far beyond the burst limit
      shots.push(photo(h, t0 + i * 10_000, [...P.map((p, j) => face(p, j)), ...(i % 3 === 0 ? [bg()] : [])], sceneShot(sc)))
      h = flip(h, [(i * 5) % 64, (i * 5 + 1) % 64, (i * 5 + 2) % 64])
    }
    const g = findDuplicateGroups(shots).filter((x) => x.kind === 'similar')
    expect(g).toHaveLength(1)
    expect(g[0].members).toHaveLength(12)
    expect(g[0].metrics.faceUncertain).toBeFalsy() // background guests do not make the face check uncertain
    // A newcomer among the main people starts a new moment, even seconds later
    const newcomer = person()
    const joined = Array.from({ length: 3 }, (_, i) => photo(flip(h, [i]), t0 + 125_000 + i * 2000, [...P.map((p, j) => face(p, j)), face(newcomer, 3)], sceneShot(sc)))
    // A pause of several minutes also starts a new moment
    const later = Array.from({ length: 3 }, (_, i) => photo(flip(h, [i + 30]), t0 + 600_000 + i * 2000, P.map((p, j) => face(p, j)), sceneShot(sc)))
    const all = findDuplicateGroups([...shots, ...joined, ...later]).filter((x) => x.kind === 'similar')
    expect(groupsOf(all, [shots, joined, later]).sort()).toEqual([[0, 0, 3], [0, 3, 0], [12, 0, 0]])
  })

  it('burst frames from the camera are similar shots, not copies; a re-saved copy is still "identical"', () => {
    const h = randHash(1300)
    const a: DupItem = { ...photo(h, t0, [], null), orderKey: 'DCIM/NLN09744.JPG', sig: new Uint8Array(256).fill(90) }
    const b: DupItem = { ...photo(h, t0 + 400, [], null), orderKey: 'DCIM/NLN09745.JPG', sig: new Uint8Array(256).fill(90) }
    const copy: DupItem = { ...photo(h, t0, [], null), orderKey: 'export/NLN09744 copy.jpg', sig: new Uint8Array(256).fill(90), pixels: 1e6 }
    const g1 = findDuplicateGroups([a, b])
    expect(g1.map((x) => x.kind)).toEqual(['similar'])
    const g2 = findDuplicateGroups([a, copy])
    expect(g2.map((x) => x.kind)).toEqual(['identical'])
  })

  it('photos without faces still group by hashes and scene (landscapes, details)', () => {
    const h = randHash(1000), sc = scene()
    const a = photo(h, t0, [], sceneShot(sc)), b = photo(flip(h, [1, 2]), t0 + 2000, [], sceneShot(sc))
    expect(findDuplicateGroups([a, b]).filter((x) => x.kind === 'similar')).toHaveLength(1)
  })
})
