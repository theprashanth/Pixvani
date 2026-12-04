import { describe, expect, it } from 'vitest'
import { findDuplicateGroups, hamming, type DupItem } from '../apps/desktop/electron/analysis/duplicates'

let seq = 1
// mulberry32: a simple PRNG whose low bits are well distributed (an LCG's low bits are not, which skews band buckets).
const rnd = (seed: number) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (t ^ (t >>> 14)) >>> 0 } }
function randHash(seed: number): bigint { const r = rnd(seed); let v = 0n; for (let i = 0; i < 4; i++) v = (v << 16n) | BigInt(r() & 0xffff); return v }
const flip = (h: bigint, bits: number[]) => bits.reduce((x, b) => x ^ (1n << BigInt(b)), h)
const sig = (v: number) => new Uint8Array(256).fill(v)

function item(p: Partial<DupItem> & { phash: bigint }): DupItem {
  const id = seq++
  return { id, sha256: null, dhash: p.phash, sig: sig(100), captureMs: null, orderKey: `IMG_${String(id).padStart(5, '0')}.JPG`, pixels: 24e6, sizeBytes: 8e6, ...p }
}

describe('duplicate grouping', () => {
  it('TC1: 10 byte-identical files form one exact group with one kept copy', () => {
    const h = randHash(1)
    const items = Array.from({ length: 10 }, (_, i) => item({ phash: h, sha256: 'abc', captureMs: 1000, orderKey: i === 0 ? 'a/DSC_1.JPG' : `copies/DSC_1 copy ${i}.JPG` }))
    const g = findDuplicateGroups(items)
    expect(g).toHaveLength(1)
    expect(g[0]).toMatchObject({ kind: 'exact', representativeId: items[0].id, label: 'high', needsReview: false })
    expect(g[0].members).toHaveLength(10)
  })

  it('re-encoded copies (different bytes, same pixels) are "identical"; the highest resolution is kept', () => {
    const h = randHash(2)
    const a = item({ phash: h, sha256: 'x', pixels: 6e6 })
    const b = item({ phash: flip(h, [3]), sha256: 'y', pixels: 24e6 })
    const g = findDuplicateGroups([a, b, item({ phash: randHash(99) })])
    expect(g).toHaveLength(1)
    expect(g[0].kind).toBe('identical')
    expect(g[0].representativeId).toBe(b.id)
  })

  it('TC2/TC3: repeated shots of one setup group together; a different setup is a separate group', () => {
    const A = randHash(10), B = randHash(20)
    const t0 = Date.UTC(2025, 0, 24, 18)
    const setA = Array.from({ length: 15 }, (_, i) => item({ phash: flip(A, [i % 7, (i * 3) % 11 + 20]), sig: sig(60 + i * 8), captureMs: t0 + i * 2000 }))
    const setB = Array.from({ length: 10 }, (_, i) => item({ phash: flip(B, [i % 5 + 40]), sig: sig(60 + i * 8), captureMs: t0 + 60_000 + i * 2000 }))
    const g = findDuplicateGroups([...setA, ...setB])
    expect(g).toHaveLength(2)
    const sizes = g.map((x) => x.members.length).sort((a, b) => a - b)
    expect(sizes).toEqual([10, 15])
    expect(g.every((x) => x.kind === 'similar')).toBe(true)
  })

  it('identical copies do not chain: near-identical neighbours are not merged end-to-end', () => {
    const h = randHash(70)
    const a = item({ phash: h }), b = item({ phash: flip(h, [1, 2]) }), c = item({ phash: flip(h, [1, 2, 3, 4]) })
    for (const g of findDuplicateGroups([a, b, c]).filter((x) => x.kind === 'identical')) {
      const ids = g.members.map((m) => m.id)
      expect(ids.includes(a.id) && ids.includes(c.id)).toBe(false)
    }
  })

  it('prevents chaining: a slowly drifting sequence is not merged end-to-end', () => {
    let h = randHash(30)
    const chain: DupItem[] = []
    for (let i = 0; i < 12; i++) { chain.push(item({ phash: h, captureMs: i * 3000 })); h = flip(h, [i * 5 % 64, (i * 5 + 1) % 64, (i * 5 + 2) % 64, (i * 5 + 3) % 64]) }
    expect(hamming(chain[0].phash, chain[11].phash)).toBeGreaterThan(20)
    for (const g of findDuplicateGroups(chain)) {
      const ms = g.members.map((m) => chain.find((c) => c.id === m.id)!)
      for (const a of ms) for (const b of ms) expect(hamming(a.phash, b.phash)).toBeLessThanOrEqual(12)
    }
  })

  it('TC7: unique photos are never grouped', () => {
    const items = Array.from({ length: 50 }, (_, i) => item({ phash: randHash(1000 + i), captureMs: i * 1000 }))
    expect(findDuplicateGroups(items)).toEqual([])
  })

  it('TC6: similar-looking shots hours apart need stronger visual evidence', () => {
    const h = randHash(40)
    const a = item({ phash: h, captureMs: 0 })
    const b = item({ phash: flip(h, [1, 2, 3, 4, 5, 6, 7, 8]), captureMs: 3 * 3600_000 }) // distance 8
    expect(findDuplicateGroups([a, b])).toEqual([])
    const c = item({ phash: flip(h, [1, 2, 3, 4, 5, 6, 7, 8]), captureMs: 5000 })
    expect(findDuplicateGroups([a, c])).toHaveLength(1)
  })

  it('exact copies inside a similar setup stay attached to their original', () => {
    const h = randHash(50)
    const a = item({ phash: h, sha256: 's1', captureMs: 0 })
    const aCopy = item({ phash: h, sha256: 's1', captureMs: 0, orderKey: 'zz/backup.JPG' })
    const b = item({ phash: flip(h, [1, 2, 3, 4]), captureMs: 2000 })
    const g = findDuplicateGroups([a, aCopy, b])
    expect(g).toHaveLength(1)
    expect(g[0].kind).toBe('similar')
    expect(g[0].members.find((m) => m.id === aCopy.id)!.exactOf).toBe(a.id)
  })

  it('sensitivity changes the similar threshold', () => {
    const h = randHash(60)
    const a = item({ phash: h, captureMs: 0 })
    const b = item({ phash: flip(h, [0, 9, 18, 27, 36, 45, 54, 63, 5, 14, 23]), captureMs: 1000 }) // distance 11
    expect(findDuplicateGroups([a, b], 'conservative')).toEqual([])
    expect(findDuplicateGroups([a, b], 'aggressive')).toHaveLength(1)
  })

  it('scales without all-pairs comparison (20k items quickly)', () => {
    const items = Array.from({ length: 20000 }, (_, i) => item({ phash: randHash(5000 + i), captureMs: i * 1500 }))
    const t = performance.now()
    findDuplicateGroups(items)
    expect(performance.now() - t).toBeLessThan(3000)
  })
})
