import { describe, expect, it } from 'vitest'
import { findMoments, type MomentItem } from '../apps/desktop/electron/analysis/moments'

const unit = (seed: number) => { let a = seed; const v = new Float32Array(64).map(() => { a = (a * 1103515245 + 12345) % 2147483648; return a / 2147483648 - 0.5 }); const n = Math.hypot(...v); return v.map((x) => x / n) }
const near = (base: Float32Array, k: number, seed: number) => { const n = unit(seed); const v = base.map((x, i) => x + k * n[i]); const m = Math.hypot(...v); return v.map((x) => x / m) }
let id = 1
const shot = (t: number, emb: Float32Array | null, phash = 0n): MomentItem => ({ id: id++, captureMs: t, embedding: emb, phash })

describe('moments', () => {
  it('a ritual with changing people but one scene is one moment; a different scene or a long pause starts another', () => {
    const mandapam = unit(1), stage = unit(2)
    const ritual = Array.from({ length: 15 }, (_, i) => shot(i * 8000, near(mandapam, 0.3, 100 + i))) // 2 min
    const stageShots = Array.from({ length: 4 }, (_, i) => shot(125_000 + i * 3000, near(stage, 0.3, 200 + i)))
    const later = Array.from({ length: 3 }, (_, i) => shot(600_000 + i * 3000, near(mandapam, 0.3, 300 + i)))
    const m = findMoments([...ritual, ...stageShots, ...later])
    expect(m.map((x) => x.length)).toEqual([15, 4, 3])
  })

  it('alternating angles continue their own moments', () => {
    const a = unit(3), b = unit(4)
    const xs = Array.from({ length: 8 }, (_, i) => shot(i * 5000, near(i % 2 ? b : a, 0.3, 400 + i)))
    expect(findMoments(xs).map((m) => m.length).sort()).toEqual([4, 4])
  })

  it('caps a moment at 5 minutes and leaves untimed photos out', () => {
    const s = unit(5)
    const xs = Array.from({ length: 40 }, (_, i) => shot(i * 15_000, near(s, 0.3, 500 + i))) // 10 min continuous
    const m = findMoments([...xs, { id: 999, captureMs: null, embedding: s, phash: 0n }])
    expect(m.length).toBe(2)
    expect(m.flat()).not.toContain(999)
  })
})
