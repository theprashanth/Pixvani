/**
 * Phase 9 benchmark: time and memory of the analysis steps that grow with the project, on wedding-like synthetic data
 * (no photos needed), and optionally on a real processed project.
 *
 *   node scripts/benchmark.mjs [sizes=1500,10000,30000] [userData]
 *
 * Synthetic data: bursts of 1–8 shots, a few seconds apart; 1–12 faces per photo drawn from a guest population
 * (~1 person per 8 photos plus the couple in 40% of photos); faces of one person have cosine ≈ 0.6 (SFace, measured),
 * different people ≈ 0. pHash of shots in a burst differ by a few bits.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sizes = (process.argv[2] ?? '1500,10000,30000').split(',').map(Number)
const userData = process.argv[3]
const vite = await createServer({ root, logLevel: 'error', server: { middlewareMode: true, hmr: false }, appType: 'custom', configFile: false })
const { findDuplicateGroups } = await vite.ssrLoadModule('/apps/desktop/electron/analysis/duplicates.ts')
const { clusterPeople } = await vite.ssrLoadModule('/apps/desktop/electron/analysis/faces.ts')
const { findMoments } = await vite.ssrLoadModule('/apps/desktop/electron/analysis/moments.ts')

let seed = 7
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd())
const unit = (v) => { let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n); return v.map((x) => x / n) }
const randVec = (d) => unit(Float32Array.from({ length: d }, gauss))
const noisy = (base, sigma) => unit(base.map((x) => x + gauss() * sigma))
const rand64 = () => (BigInt(Math.floor(rnd() * 2 ** 32)) << 32n) | BigInt(Math.floor(rnd() * 2 ** 32))
const flip = (h, bits) => { for (let i = 0; i < bits; i++) h ^= 1n << BigInt(Math.floor(rnd() * 64)); return h }

function synth(n) {
  const people = Array.from({ length: Math.max(20, Math.round(n / 8)) }, () => randVec(128))
  const couple = [randVec(128), randVec(128)]
  const items = [], faces = []
  let t = Date.UTC(2026, 1, 20, 9), id = 0
  while (items.length < n) {
    const burst = 1 + Math.floor(rnd() * 8), ph = rand64(), dh = rand64(), scene = randVec(384)
    const who = [...(rnd() < 0.4 ? couple : []), ...Array.from({ length: Math.floor(rnd() * 11) }, () => people[Math.floor(rnd() * people.length)])]
    for (let b = 0; b < burst && items.length < n; b++) {
      id++
      const fs = who.map((p, k) => ({ emb: noisy(p, 0.072), x: 0.05 + k * 0.07, y: 0.3, w: 0.06, h: 0.08, sizePx: 40 + rnd() * 120, score: 0.9, yaw: 0, roll: 0 }))
      items.push({ id, sha256: null, phash: flip(ph, b ? 3 : 0), dhash: flip(dh, b ? 3 : 0), sig: null, captureMs: t, orderKey: `IMG_${String(id).padStart(6, '0')}`, pixels: 24e6, sizeBytes: 12e6, faces: fs, embedding: noisy(scene, 0.01) })
      for (const f of fs) faces.push({ ...f, imageId: id })
      t += 1000 + rnd() * 3000
    }
    t += 20_000 + rnd() * 120_000
  }
  return { items, faces }
}

const mb = () => Math.round(process.memoryUsage().heapUsed / 1e6)
const time = (label, fn) => { global.gc?.(); const m0 = mb(), t0 = performance.now(); const r = fn(); const ms = performance.now() - t0; console.log(`  ${label.padEnd(22)} ${ms >= 1000 ? (ms / 1000).toFixed(1) + ' s' : Math.round(ms) + ' ms'}  (heap ${m0} → ${mb()} MB)`); return r }

for (const n of sizes) {
  const { items, faces } = synth(n)
  console.log(`\n${n.toLocaleString('en-IN')} photos, ${faces.length.toLocaleString('en-IN')} faces`)
  const groups = time('grouping', () => findDuplicateGroups(items, 'balanced'))
  const cl = time('person clustering', () => clusterPeople(faces))
  time('moments', () => findMoments(items.map((i) => ({ id: i.id, captureMs: i.captureMs, embedding: i.embedding }))))
  console.log(`  → ${groups.length} groups, ${new Set(cl.filter((c) => c >= 0)).size} people`)
}

if (userData) {
  const { openDatabase } = await vite.ssrLoadModule('/database/connection.ts')
  const { loadDupItems } = await vite.ssrLoadModule('/database/repositories/groups.ts')
  const { loadClusterInput } = await vite.ssrLoadModule('/database/repositories/faces.ts')
  const { computeSelection } = await vite.ssrLoadModule('/database/repositories/selection.ts')
  const db = openDatabase(path.join(userData, 'pixvani.db'))
  const pid = db.prepare('SELECT id FROM projects LIMIT 1').get().id
  console.log(`\nReal project in ${userData}`)
  const items = time('load items', () => loadDupItems(db, pid))
  time('grouping', () => findDuplicateGroups(items, 'balanced'))
  const ci = time('load faces', () => loadClusterInput(db, pid))
  const pc = time('person clustering', () => clusterPeople(ci.input ?? ci))
  console.log(`  → ${items.length} photos, ${pc.length} faces, ${new Set(pc.filter((c) => c >= 0)).size} clusters (incl. singletons)`)
  time('selection (all groups)', () => computeSelection(db, pid))
}
await vite.close()
