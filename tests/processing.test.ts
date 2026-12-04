import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { openDatabase, type Db } from '../database/connection'
import { createProject, getProject } from '../database/repositories/projects'
import { listImages, scanSummary } from '../database/repositories/images'
import { latestJob, recoverInterruptedJobs } from '../database/repositories/jobs'
import { groupCounts, listGroups, setRepresentative } from '../database/repositories/groups'
import { copyFileSync } from 'node:fs'
import { DEFAULT_SELECTION_PREFERENCES } from '../shared/constants'
import type { ProcessingProgress } from '../shared/types'
import { EngineManager } from '../apps/desktop/electron/services/engine'
import { ProcessingManager } from '../apps/desktop/electron/services/processing'
import { ModelManager } from '../apps/desktop/electron/services/models'

const ROOT = path.resolve(import.meta.dirname, '..')
const PY = path.join(ROOT, 'engine/.venv/bin/python')
const tmp = mkdtempSync(path.join(os.tmpdir(), 'pixvani-proc-'))
const src = path.join(tmp, 'SSD', 'Wedding')
const dest = path.join(tmp, 'SSD', 'Pixvani_Selected')
const thumbs = path.join(tmp, 'appdata', 'thumbs')
let engine: EngineManager

function makePhotos(dir: string, n: number, prefix = 'DSC') {
  mkdirSync(dir, { recursive: true })
  execFileSync(PY, ['-c', `
import sys
from PIL import Image
d, n, p = sys.argv[1], int(sys.argv[2]), sys.argv[3]
for i in range(n):
    im = Image.new('RGB', (640, 480), ((i*37)%255, (i*91)%255, 120))
    ex = Image.Exif(); ex[271]='Nikon'; ex[272]='Z8'; ex.get_ifd(0x8769)[36867]=f'2025:02:10 19:{i//60%60:02d}:{i%60:02d}'
    im.save(f'{d}/{p}_{i:04d}.JPG', 'JPEG', exif=ex, quality=80)
`, dir, String(n), prefix])
}

const hashDir = (d: string) => {
  const h = createHash('sha256')
  for (const f of readdirSync(d, { recursive: true }).map(String).sort()) {
    const p = path.join(d, f)
    try { h.update(f); h.update(readFileSync(p)) } catch { /* dir */ }
  }
  return h.digest('hex')
}

function waitFor(pm: ProcessingManager, states: ProcessingProgress['state'][]): Promise<ProcessingProgress> {
  return new Promise((resolve) => {
    const h = (p: ProcessingProgress) => { if (states.includes(p.state)) { pm.off('progress', h); resolve(p) } }
    pm.on('progress', h)
  })
}

function newProject(db: Db) {
  return createProject(db, {
    name: 'Arjun & Meera', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: src, recursive: true }],
    destinationPath: dest, selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES }
  })
}

beforeAll(async () => {
  makePhotos(src, 120)
  makePhotos(path.join(src, 'Reception'), 30, 'REC')
  writeFileSync(path.join(src, 'broken.jpg'), 'definitely not a jpeg')
  mkdirSync(dest, { recursive: true })
  // Real models, installed once into a cache outside the repo through the app's own installer (downloads + SHA-256 check).
  const modelsDir = process.env.PIXVANI_TEST_MODELS ?? path.join(os.homedir(), '.cache', 'pixvani-test-models')
  const mdb = openDatabase(':memory:')
  await new ModelManager(ROOT, modelsDir, mdb).install(() => {})
  engine = new EngineManager(ROOT, modelsDir)
  const s = await engine.start()
  expect(s.state).toBe('ready')
}, 600000)
afterAll(async () => { await engine.stop(); rmSync(tmp, { recursive: true, force: true }) })

describe('processing pipeline (real engine)', () => {
  it('scans, extracts metadata, builds thumbnails and never touches the source', async () => {
    const before = hashDir(src)
    const db = openDatabase(':memory:')
    const p = newProject(db)
    const pm = new ProcessingManager(db, engine, thumbs)
    const seen: ProcessingProgress[] = []
    pm.on('progress', (x) => seen.push(x))
    const done = waitFor(pm, ['done', 'failed'])
    await pm.start(p.id)
    expect((await done).state).toBe('done')

    const s = scanSummary(db, p.id)
    expect(s.total).toBe(151)
    expect(s.done).toBe(150)
    expect(s.unsupported + s.failed).toBe(1)
    expect(s.withCaptureTime).toBe(150)
    const img = listImages(db, p.id, { offset: 0, limit: 1, status: 'done' })[0]
    expect(img).toMatchObject({ width: 640, height: 480, cameraMake: 'Nikon', cameraModel: 'Z8', hasThumb: true })
    expect(existsSync(path.join(thumbs, String(p.id), `${img.id}.jpg`))).toBe(true)
    expect(getProject(db, p.id)!.coverImageId).not.toBeNull()
    // The Scanned photos list pages through every photo (it used to stop at 60), and 'problem' lists every unreadable one
    const pages = [0, 60, 120].flatMap((offset) => listImages(db, p.id, { offset, limit: 60, status: 'done' }))
    expect(pages).toHaveLength(150)
    expect(new Set(pages.map((i) => i.id)).size).toBe(150)
    const problems = listImages(db, p.id, { offset: 0, limit: 500, status: 'problem' })
    expect(problems).toHaveLength(1)
    expect(['failed', 'unsupported']).toContain(problems[0].metaStatus)
    // progress is real: monotonic, totals match
    const meta = seen.filter((x) => x.stage === 'metadata' && x.total)
    expect(meta.at(-1)!.processed).toBe(meta.at(-1)!.total)
    expect(seen.every((x) => x.stage !== 'discovery' || x.total === null || x.total === 151)).toBe(true)
    // Phase 4 stage ran with the real models: every readable photo analysed, embeddings stored (no faces in these synthetic images)
    const fr = db.prepare("SELECT SUM(face_status = 'done') done, SUM(image_embedding IS NOT NULL) emb, COALESCE(SUM(face_count), 0) faces FROM images WHERE project_id = ?").get(p.id) as { done: number; emb: number; faces: number }
    expect(fr).toEqual({ done: 150, emb: 150, faces: 0 })
    expect(seen.some((x) => x.stage === 'faces' && x.processed === 150)).toBe(true)
    // Phase 5 quality metrics measured for every analysed photo
    const qr = db.prepare("SELECT SUM(i.quality_status = 'done') done, COUNT(q.image_id) rows FROM images i LEFT JOIN image_quality q ON q.image_id = i.id WHERE i.project_id = ?").get(p.id) as { done: number; rows: number }
    expect(qr).toEqual({ done: 150, rows: 150 })
    expect(seen.some((x) => x.stage === 'quality' && x.processed === 150)).toBe(true)
    expect(hashDir(src)).toBe(before)
    expect(readdirSync(src).some((f) => f.includes('thumb') || f.endsWith('.db'))).toBe(false)
  }, 300000)

  it('pauses, recovers after a simulated crash, and resumes to completion', async () => {
    const db = openDatabase(':memory:')
    const p = newProject(db)
    const pm = new ProcessingManager(db, engine, thumbs)
    const paused = waitFor(pm, ['paused', 'done'])
    await pm.start(p.id)
    pm.pause(p.id)
    expect((await paused).state).toBe('paused')
    expect(getProject(db, p.id)!.status).toBe('paused')

    // Simulate a crash while running: a job left 'running' is recovered as 'paused'.
    db.prepare("UPDATE processing_jobs SET status = 'running'").run()
    expect(recoverInterruptedJobs(db)).toEqual([p.id])
    expect(latestJob(db, p.id)!.status).toBe('paused')

    const pm2 = new ProcessingManager(db, engine, thumbs)
    const done = waitFor(pm2, ['done', 'failed'])
    await pm2.start(p.id)
    expect((await done).state).toBe('done')
    expect(scanSummary(db, p.id).done).toBe(150)
    expect(getProject(db, p.id)!.status).toBe('in_review')
  }, 120000)

  it('pauses safely when the source disappears, refuses to resume until it is back', async () => {
    const db = openDatabase(':memory:')
    const p = newProject(db)
    const pm = new ProcessingManager(db, engine, thumbs)
    const stopped = waitFor(pm, ['disconnected', 'done', 'failed'])
    pm.on('progress', (x) => {
      if (x.stage === 'metadata' && x.processed > 0 && existsSync(src)) { renameSync(src, src + '_gone'); void pm.checkConnection() }
    })
    await pm.start(p.id)
    const r = await stopped
    pm.removeAllListeners('progress')
    expect(r.state).toBe('disconnected')
    expect(getProject(db, p.id)!.status).toBe('source_disconnected')
    await expect(pm.start(p.id)).rejects.toThrow(/not available/)
    renameSync(src + '_gone', src)
    const done = waitFor(pm, ['done', 'failed'])
    await pm.start(p.id)
    expect((await done).state).toBe('done')
    expect(scanSummary(db, p.id)).toMatchObject({ done: 150, missing: 0 })
  }, 120000)

  it('Phase 9: pauses when the second of two sources disappears, without marking its photos failed', async () => {
    const src2 = path.join(tmp, 'card2')
    makePhotos(src2, 40, 'CARD2')
    const db = openDatabase(':memory:')
    const p = createProject(db, {
      name: 'Two cards', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: src, recursive: true }, { path: src2, recursive: true }],
      destinationPath: dest, selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES }
    })
    const pm = new ProcessingManager(db, engine, thumbs)
    const stopped = waitFor(pm, ['disconnected', 'done', 'failed'])
    // Unplug card 2 as soon as metadata starts; no connection poll: the batch-level check alone must notice.
    pm.on('progress', (x) => { if (x.stage === 'metadata' && existsSync(src2)) renameSync(src2, src2 + '_gone') })
    await pm.start(p.id)
    const r = await stopped
    pm.removeAllListeners('progress')
    expect(r.state).toBe('disconnected')
    expect((db.prepare("SELECT COUNT(*) n FROM images WHERE project_id = ? AND meta_status = 'failed' AND filename LIKE 'CARD2%'").get(p.id) as { n: number }).n).toBe(0)
    renameSync(src2 + '_gone', src2)
    const done = waitFor(pm, ['done', 'failed'])
    await pm.start(p.id)
    expect((await done).state).toBe('done')
    expect(scanSummary(db, p.id)).toMatchObject({ done: 190, missing: 0 })
  }, 120000)

  it('rescan detects changed and removed files', async () => {
    const db = openDatabase(':memory:')
    const p = newProject(db)
    const pm = new ProcessingManager(db, engine, thumbs)
    let done = waitFor(pm, ['done', 'failed'])
    await pm.start(p.id)
    await done
    const moved = path.join(tmp, 'DSC_0000.JPG')
    renameSync(path.join(src, 'DSC_0000.JPG'), moved)
    done = waitFor(pm, ['done', 'failed'])
    await pm.start(p.id)
    await done
    expect(scanSummary(db, p.id)).toMatchObject({ total: 150, missing: 1 })
    renameSync(moved, path.join(src, 'DSC_0000.JPG'))
  }, 120000)
})

describe('duplicate detection (real engine)', () => {
  const dsrc = path.join(tmp, 'DupSSD', 'Event')
  beforeAll(() => {
    mkdirSync(dsrc, { recursive: true })
    // 6 distinct scenes; scene 0 shot 8 times with small shifts (repeated setup)
    execFileSync(PY, ['-c', `
import sys, random
from PIL import Image, ImageDraw
d = sys.argv[1]
def scene(seed, shift=0):
    r = random.Random(seed)
    im = Image.new('RGB', (900, 600), (r.randint(30,200), r.randint(30,200), r.randint(30,200)))
    dr = ImageDraw.Draw(im)
    for _ in range(14):
        x, y, rad = r.randint(0,900), r.randint(0,600), r.randint(30,160)
        dr.ellipse((x-rad+shift, y-rad, x+rad+shift, y+rad), fill=(r.randint(0,255), r.randint(0,255), r.randint(0,255)))
    return im
for s in range(1, 6):
    ex = Image.Exif(); ex.get_ifd(0x8769)[36867] = f'2025:02:10 1{s}:00:00'
    scene(s).save(f'{d}/UNIQUE_{s}.JPG', quality=90, exif=ex)
for k in range(8):
    ex = Image.Exif(); ex.get_ifd(0x8769)[36867] = f'2025:02:10 20:00:{k*3:02d}'
    scene(100, shift=k*6).save(f'{d}/SETUP_{k}.JPG', quality=88 + k % 3, exif=ex)
scene(200).save(f'{d}/ORIG.JPG', quality=95)
scene(200).resize((600, 400)).save(f'{d}/ORIG_small_reencoded.JPG', quality=70)
`, dsrc])
    for (let i = 1; i <= 9; i++) copyFileSync(path.join(dsrc, 'UNIQUE_1.JPG'), path.join(dsrc, `UNIQUE_1 copy ${i}.JPG`))
  }, 60000)

  it('TC1/TC2/TC7: finds exact copies, re-encoded copies and a repeated setup; keeps unique photos', async () => {
    const db = openDatabase(':memory:')
    const p = createProject(db, { name: 'Dup', eventType: 'Reception', eventDate: null, notes: null, sources: [{ path: dsrc, recursive: true }], destinationPath: dest, selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
    const pm = new ProcessingManager(db, engine, thumbs)
    const done = waitFor(pm, ['done', 'failed'])
    await pm.start(p.id)
    expect((await done).state).toBe('done')
    const c = groupCounts(db, p.id)
    expect(c.exact).toEqual({ groups: 1, photos: 10 })
    expect(c.identical).toEqual({ groups: 1, photos: 2 })
    // pHash alone may split a drifting sequence conservatively, but must group only SETUP shots, all of them,
    // and must flag any loose group for review.
    const sims = listGroups(db, p.id, { kind: 'similar', offset: 0, limit: 20 })
    const simNames = sims.flatMap((g) => g.members.map((m) => m.filename)).sort()
    expect(simNames).toEqual(Array.from({ length: 8 }, (_, k) => `SETUP_${k}.JPG`))
    expect(sims.length).toBeLessThanOrEqual(2)
    for (const g of sims) if (g.confidenceLabel !== 'high') expect(g.needsReview).toBe(true)
    const exact = listGroups(db, p.id, { kind: 'exact', offset: 0, limit: 5 })[0]
    expect(exact.members.find((m) => m.imageId === exact.representativeId)!.filename).toBe('UNIQUE_1.JPG')
    const ident = listGroups(db, p.id, { kind: 'identical', offset: 0, limit: 5 })[0]
    expect(ident.members.find((m) => m.imageId === ident.representativeId)!.filename).toBe('ORIG.JPG')
    expect(getProject(db, p.id)!.status).toBe('in_review')

    // TC13-style: a manual choice survives re-analysis
    const sim = listGroups(db, p.id, { kind: 'similar', offset: 0, limit: 5 })[0]
    const other = sim.members.find((m) => m.imageId !== sim.representativeId)!.imageId
    setRepresentative(db, sim.id, other)
    await pm.group(p.id)
    const after = listGroups(db, p.id, { kind: 'similar', offset: 0, limit: 5 }).find((g) => g.id === sim.id)
    expect(after).toMatchObject({ id: sim.id, representativeId: other, manual: true })
    expect(groupCounts(db, p.id).exact.groups).toBe(1)
  }, 120000)
})
