import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { AnalysisRunner } from '../apps/desktop/electron/analysis/runner'
import { findDuplicateGroups, type DupItem } from '../apps/desktop/electron/analysis/duplicates'

const BUILT = path.resolve(import.meta.dirname, '../out/main/groupingWorker.js')
const items = (): DupItem[] => {
  const base = 0x0123456789abcdefn
  return Array.from({ length: 30 }, (_, i) => ({
    id: i + 1, sha256: i < 2 ? 'same' : null, phash: base ^ (1n << BigInt(i % 6)), dhash: base, sig: new Uint8Array(256).fill(20 + i * 7),
    captureMs: 1000 * i, orderKey: `IMG_${i}.JPG`, pixels: 1e6, sizeBytes: 1000 + i,
    faces: i % 2 ? [] : null, embedding: i % 2 ? new Float32Array(384).fill(1 / Math.sqrt(384)) : null
  }))
}

describe('analysis runner', () => {
  it('runs in-process when no built worker exists, with identical results', async () => {
    const r = new AnalysisRunner(null)
    expect(r.usesWorker).toBe(false)
    expect(await r.group(items(), 'balanced')).toEqual(findDuplicateGroups(items(), 'balanced'))
  })

  it.skipIf(!existsSync(BUILT))('the built worker thread gives the same groups and clusters (run `npm run build` first)', async () => {
    const r = new AnalysisRunner(BUILT)
    try {
      expect(await r.group(items(), 'balanced')).toEqual(findDuplicateGroups(items(), 'balanced'))
      const v = new Float32Array(128); v[3] = 1
      expect(await r.cluster([{ emb: v, sizePx: 80, imageId: 1 }, { emb: v, sizePx: 80, imageId: 2 }])).toEqual([0, 0])
    } finally { await r.close() }
  })
})
