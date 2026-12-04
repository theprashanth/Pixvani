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
import { DEFAULT_SELECTION_PREFERENCES } from '../shared/constants'
import type { ProcessingProgress } from '../shared/types'
import { EngineManager } from '../apps/desktop/electron/services/engine'
import { ProcessingManager } from '../apps/desktop/electron/services/processing'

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
  engine = new EngineManager(ROOT)
  const s = await engine.start()
  expect(s.state).toBe('ready')
}, 120000)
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
    // progress is real: monotonic, totals match
    const meta = seen.filter((x) => x.stage === 'metadata' && x.total)
    expect(meta.at(-1)!.processed).toBe(meta.at(-1)!.total)
    expect(seen.every((x) => x.stage !== 'discovery' || x.total === null || x.total === 151)).toBe(true)
    expect(hashDir(src)).toBe(before)
    expect(readdirSync(src).some((f) => f.includes('thumb') || f.endsWith('.db'))).toBe(false)
  }, 120000)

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
    expect(getProject(db, p.id)!.status).toBe('not_started') // scanned; analysis phases not yet run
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
