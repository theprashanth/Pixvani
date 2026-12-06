import { access, constants, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import type { JobEvent, ProcessingProgress, Project } from '@shared/types'
import type { Db } from '../../../../database/connection'
import { getProject, setProjectStatus } from '../../../../database/repositories/projects'
import {
  applyMetadata, markUnseenMissing, pendingMetadata, resetFailed, sampleDoneImages, setCoverIfMissing, upsertDiscovered,
  type DiscoveredFile, type MetadataResult
} from '../../../../database/repositories/images'
import { addJobEvent, createJob, latestJob, updateJob } from '../../../../database/repositories/jobs'
import { walkPhotos } from './folderScan'
import { AnalysisRunner } from '../analysis/runner'
import { groupCounts, loadDupItems, replaceAutoGroups } from '../../../../database/repositories/groups'
import { getPreferences } from '../../../../database/repositories/preferences'
import { loadMomentItems, replaceMoments } from '../../../../database/repositories/moments'
import { qualityBatch, saveQualityResults, type QualityResult } from '../../../../database/repositories/quality'
import { identifyBatch, identifyPending, loadClusterInput, saveFaceResults, saveIdentifyResults, writePersonClusters, type FaceResult } from '../../../../database/repositories/faces'
import { applyReferenceLabels } from '../../../../database/repositories/references'

/** Minimal engine surface used here (lets tests substitute a fake). */
export interface EngineLike { request(type: string, payload: Record<string, unknown>, timeoutMs?: number): Promise<unknown> }

interface Checkpoint { stage: 'discovery' | 'metadata' | 'fingerprints' | 'faces' | 'quality' | 'grouping'; run: number }

const BATCH = 24
const DISCOVERY_FLUSH = 400

export class StopSignal extends Error { constructor(public reason: 'pause' | 'cancel' | 'disconnected') { super(reason) } }

/**
 * Runs Phase-2 processing for one project at a time: source check → discovery → metadata & thumbnails.
 * Progress is emitted from real counters only. Every batch is committed, so pausing, quitting or a
 * drive disconnect loses at most the batch in flight; resuming continues from the persisted state.
 */
export class ProcessingManager extends EventEmitter {
  private current: { projectId: number; jobId: number; stop: StopSignal['reason'] | null; progress: ProcessingProgress } | null = null
  readonly workers = Math.max(2, Math.min(6, os.cpus().length - 2))

  private runner = new AnalysisRunner()

  constructor(private db: Db, private engine: EngineLike, private thumbsDir: string) { super() }

  active(): ProcessingProgress | null { return this.current?.progress ?? null }

  thumbPath(projectId: number, imageId: number): string {
    return path.join(this.thumbsDir, String(projectId), `${imageId}.jpg`)
  }

  private log(projectId: number, level: JobEvent['level'], message: string) {
    this.emit('log', addJobEvent(this.db, projectId, level, message))
  }

  private emitProgress(patch: Partial<ProcessingProgress>) {
    if (!this.current) return
    this.current.progress = { ...this.current.progress, ...patch }
    this.emit('progress', this.current.progress)
  }

  /** Starts a fresh scan or resumes a paused/interrupted one. Returns immediately; work continues in the background. */
  async start(projectId: number, opts: { retryFailed?: boolean } = {}): Promise<void> {
    if (this.current) {
      if (this.current.projectId === projectId) throw new Error('This project is already processing.')
      throw new Error('Another project is processing. Pause or cancel it first.')
    }
    const project = getProject(this.db, projectId)
    if (!project) throw new Error('Project not found')
    await this.verifySources(project)

    const prev = latestJob(this.db, projectId)
    const resumable = prev && (prev.status === 'paused') && prev.checkpoint_json
    let cp: Checkpoint = resumable ? JSON.parse(prev.checkpoint_json!) : { stage: 'discovery', run: Date.now() }
    if (!resumable && !opts.retryFailed && prev?.status === 'done') {
      // A completed project being rescanned starts from discovery to pick up added/changed/removed files.
      cp = { stage: 'discovery', run: Date.now() }
    }
    if (opts.retryFailed) {
      this.db.prepare("UPDATE images SET hash_status = 'pending' WHERE project_id = ? AND hash_status = 'failed'").run(projectId)
      const n = resetFailed(this.db, projectId)
      this.log(projectId, 'info', `Retrying ${n} photo(s) that previously failed.`)
      cp = { stage: 'metadata', run: cp.run }
    }
    const jobId = resumable && !opts.retryFailed ? prev.id : createJob(this.db, projectId, cp.stage, cp)
    if (resumable && !opts.retryFailed) updateJob(this.db, jobId, { status: 'running', error: null })
    const baseElapsed = resumable && !opts.retryFailed ? prev.elapsed_ms : 0

    this.current = {
      projectId, jobId, stop: null,
      progress: {
        projectId, projectName: project.name, jobId, stage: 'checking', state: 'running', processed: 0, total: null, failed: 0,
        discovered: 0, ratePerSec: null, elapsedMs: baseElapsed, etaMs: null, currentFile: null, currentImageId: null, message: null
      }
    }
    setProjectStatus(this.db, projectId, 'scanning')
    this.log(projectId, 'info', resumable ? 'Resuming processing.' : 'Processing started.')
    this.emit('progress', this.current.progress)
    void this.run(project, cp, baseElapsed)
  }

  pause(projectId: number) { this.requestStop(projectId, 'pause') }
  cancel(projectId: number) { this.requestStop(projectId, 'cancel') }
  /** Called by the storage watcher when volumes change. */
  async checkConnection(): Promise<void> {
    const c = this.current
    if (!c || c.stop) return
    const p = getProject(this.db, c.projectId)
    if (!p) return
    for (const s of p.sources) {
      try { await access(s.path, constants.R_OK) } catch { this.requestStop(c.projectId, 'disconnected'); return }
    }
  }

  /**
   * Called when a batch reports missing files: if any source folder is unreachable (a drive unplugged, a share gone)
   * the run pauses as "disconnected" instead of marking those photos failed. Checks every source, not only the first.
   */
  private async assertSourcesReachable(project: { sources: { path: string }[] }): Promise<void> {
    for (const s of project.sources) {
      try { await access(s.path, constants.R_OK) } catch { throw new StopSignal('disconnected') }
    }
  }

  private requestStop(projectId: number, reason: StopSignal['reason']) {
    if (!this.current || this.current.projectId !== projectId) throw new Error('This project is not processing.')
    this.current.stop = reason
    this.emitProgress({ state: reason === 'cancel' ? 'cancelling' : 'pausing' })
  }

  private checkStop() {
    if (this.current?.stop) throw new StopSignal(this.current.stop)
  }

  /**
   * Confirms every source is reachable. When resuming, also spot-checks previously processed files
   * so a different drive mounted at the same path is not silently mixed into the project.
   */
  async verifySources(project: Project): Promise<void> {
    for (const s of project.sources) {
      try {
        const st = await stat(s.path)
        if (!st.isDirectory()) throw new Error()
      } catch {
        setProjectStatus(this.db, project.id, 'source_disconnected')
        throw new Error(`Source folder not available: ${s.path}. Reconnect the drive and try again.`)
      }
    }
    const sample = sampleDoneImages(this.db, project.id, 20)
    if (sample.length >= 5) {
      let matches = 0
      for (const f of sample) { try { if ((await stat(f.absPath)).size === f.sizeBytes) matches++ } catch { /* missing */ } }
      if (matches / sample.length < 0.5) {
        throw new Error('The connected drive does not match the photos previously scanned for this project (most sampled files are missing or changed). Check that the correct drive is connected.')
      }
    }
  }

  private async run(project: Project, cp: Checkpoint, baseElapsed: number) {
    const c = this.current!
    const t0 = Date.now()
    const elapsed = () => baseElapsed + (Date.now() - t0)
    try {
      if (cp.stage === 'discovery') {
        await this.discover(project, cp.run, elapsed)
        cp = { stage: 'metadata', run: cp.run }
        updateJob(this.db, c.jobId, { stage: 'metadata', checkpoint: cp, elapsedMs: elapsed() })
      }
      if (cp.stage === 'metadata') {
        await this.extractMetadata(project, elapsed)
        setCoverIfMissing(this.db, project.id)
        cp = { stage: 'fingerprints', run: cp.run }
        updateJob(this.db, c.jobId, { stage: 'fingerprints', checkpoint: cp, elapsedMs: elapsed() })
      }
      if (cp.stage === 'fingerprints') {
        await this.fingerprint(project, elapsed)
        cp = { stage: 'faces', run: cp.run }
        updateJob(this.db, c.jobId, { stage: 'faces', checkpoint: cp, elapsedMs: elapsed() })
      }
      if (cp.stage === 'faces') {
        await this.analyzeFaces(project, elapsed)
        cp = { stage: 'quality', run: cp.run }
        updateJob(this.db, c.jobId, { stage: 'quality', checkpoint: cp, elapsedMs: elapsed() })
      }
      if (cp.stage === 'quality') {
        await this.analyzeQuality(project, elapsed)
        await this.identifyFaces(project, elapsed)
        cp = { stage: 'grouping', run: cp.run }
        updateJob(this.db, c.jobId, { stage: 'grouping', checkpoint: cp, elapsedMs: elapsed() })
      }
      this.checkStop()
      await this.group(project.id)
      updateJob(this.db, c.jobId, { status: 'done', elapsedMs: elapsed() })
      setProjectStatus(this.db, project.id, 'in_review')
      const failed = c.progress.failed
      this.log(project.id, failed ? 'warning' : 'success', `Duplicate analysis complete${failed ? ` (${failed} photo(s) in the last stage could not be read)` : ''}. Review the results in Selections.`)
      this.emitProgress({ stage: 'done', state: 'done', elapsedMs: elapsed(), etaMs: null, currentFile: null })
      this.emit('finished', project.id, 'done')
    } catch (e) {
      const el = elapsed()
      if (e instanceof StopSignal) {
        if (e.reason === 'cancel') {
          updateJob(this.db, c.jobId, { status: 'cancelled', elapsedMs: el })
          setProjectStatus(this.db, project.id, 'not_started')
          this.log(project.id, 'warning', 'Processing cancelled. Already processed photos are kept; scanning again continues where it stopped.')
          this.emitProgress({ state: 'cancelled', elapsedMs: el, etaMs: null })
        } else {
          updateJob(this.db, c.jobId, { status: 'paused', elapsedMs: el, checkpoint: cp, error: e.reason === 'disconnected' ? 'Source disconnected' : null })
          setProjectStatus(this.db, project.id, e.reason === 'disconnected' ? 'source_disconnected' : 'paused')
          this.log(project.id, e.reason === 'disconnected' ? 'error' : 'info', e.reason === 'disconnected'
            ? 'Source drive disconnected. Progress saved — reconnect the drive and resume.' : 'Processing paused. Progress saved.')
          this.emitProgress({ state: e.reason === 'disconnected' ? 'disconnected' : 'paused', elapsedMs: el, etaMs: null })
        }
        this.emit('finished', project.id, e.reason)
      } else {
        const msg = (e as Error).message
        updateJob(this.db, c.jobId, { status: 'paused', elapsedMs: el, checkpoint: cp, error: msg })
        setProjectStatus(this.db, project.id, 'failed')
        this.log(project.id, 'error', `Processing stopped: ${msg}`)
        this.emitProgress({ state: 'failed', message: msg, elapsedMs: el, etaMs: null })
        this.emit('finished', project.id, 'failed')
      }
    } finally {
      this.current = null
    }
  }

  private async discover(project: Project, run: number, elapsed: () => number) {
    const c = this.current!
    this.emitProgress({ stage: 'discovery', processed: 0, total: null, ratePerSec: null, etaMs: null })
    this.log(project.id, 'info', `Discovering photos in ${project.sources.length} source folder(s)…`)
    let buffer: DiscoveredFile[] = []
    let found = 0
    let added = 0
    let lastEmit = 0
    const flush = () => { added += upsertDiscovered(this.db, project.id, run, buffer); buffer = [] }
    for (const s of project.sources) {
      const summary = await walkPhotos(s.path, { recursive: s.recursive, exclude: [project.destinationPath] }, async (f) => {
        this.checkStop()
        buffer.push({ sourceId: s.id, ...f })
        found++
        if (buffer.length >= DISCOVERY_FLUSH) flush()
        if (Date.now() - lastEmit > 250) {
          lastEmit = Date.now()
          this.emitProgress({ processed: found, discovered: found, currentFile: f.relPath, elapsedMs: elapsed() })
          await new Promise((r) => setImmediate(r))
        }
      })
      flush()
      if (summary.errors.length) this.log(project.id, 'warning', `${summary.errors.length} item(s) in ${s.path} could not be read (e.g. ${summary.errors[0]}).`)
      if (summary.unsupportedCount) this.log(project.id, 'info', `${summary.unsupportedCount} non-photo or unsupported file(s) skipped in ${s.path}.`)
      this.db.prepare('UPDATE project_sources SET photo_count = ?, total_bytes = ? WHERE id = ?').run(summary.photoCount, summary.totalBytes, s.id)
    }
    this.checkStop()
    const missing = markUnseenMissing(this.db, project.id, run, project.sources.map((s) => s.id))
    if (missing) this.log(project.id, 'warning', `${missing} previously scanned photo(s) are no longer in the source folder.`)
    this.log(project.id, 'success', `Discovered ${found.toLocaleString('en-IN')} photos (${added.toLocaleString('en-IN')} new).`)
    this.emitProgress({ processed: found, discovered: found, total: found })
    void c
  }

  private async extractMetadata(project: Project, elapsed: () => number) {
    const c = this.current!
    const remaining = (this.db.prepare("SELECT COUNT(*) n FROM images WHERE project_id = ? AND meta_status = 'pending'").get(project.id) as { n: number }).n
    this.emitProgress({ stage: 'metadata', processed: 0, total: remaining, failed: 0, ratePerSec: null, etaMs: null })
    if (remaining === 0) { this.log(project.id, 'info', 'All photos already have metadata and thumbnails.'); return }
    this.log(project.id, 'info', `Reading metadata and creating thumbnails for ${remaining.toLocaleString('en-IN')} photo(s)…`)
    updateJob(this.db, c.jobId, { stage: 'metadata', total: remaining, processed: 0 })
    let processed = 0
    let failed = 0
    let lastId = 0
    const stageStart = Date.now()
    const window: { t: number; n: number }[] = []
    let consecutiveMissing = 0

    for (;;) {
      this.checkStop()
      const batch = pendingMetadata(this.db, project.id, BATCH, lastId)
      if (batch.length === 0) break
      lastId = batch[batch.length - 1].id
      this.emitProgress({ currentFile: path.basename(batch[0].absPath) })
      let results: MetadataResult[]
      try {
        const res = await this.engine.request('extract_metadata', {
          items: batch.map((b) => ({ id: b.id, path: b.absPath, thumb_path: this.thumbPath(project.id, b.id) })),
          thumb_size: 512, workers: this.workers
        }, 180000) as { results: MetadataResult[] }
        results = res.results
      } catch (e) {
        throw new Error(`AI engine error: ${(e as Error).message}`)
      }
      // A run of "missing" files usually means the drive went away mid-batch: stop without marking them.
      const missingNow = results.filter((r) => r.missing).length
      if (missingNow) await this.assertSourcesReachable(project)
      if (missingNow === results.length) consecutiveMissing += missingNow
      else consecutiveMissing = 0
      if (consecutiveMissing > 200) throw new StopSignal('disconnected')

      applyMetadata(this.db, results, (id) => this.thumbPath(project.id, id))
      processed += results.length
      const bad = results.filter((r) => !r.ok)
      failed += bad.length
      for (const b of bad.slice(0, 3)) {
        const f = batch.find((x) => x.id === b.id)
        this.log(project.id, 'warning', `${f ? path.basename(f.absPath) : b.id}: ${b.error}`)
      }
      if (processed <= BATCH) setCoverIfMissing(this.db, project.id)

      const now = Date.now()
      window.push({ t: now, n: processed })
      while (window.length > 1 && now - window[0].t > 15000) window.shift()
      const span = window.length > 1 ? (now - window[0].t) / 1000 : (now - stageStart) / 1000
      const rate = span > 0 ? (window.length > 1 ? (processed - window[0].n) / span : processed / span) : null
      const etaReliable = processed >= 3 * BATCH && rate && rate > 0
      const lastOk = [...results].reverse().find((r) => r.ok)
      updateJob(this.db, c.jobId, { processed, failed, elapsedMs: elapsed() })
      this.emitProgress({
        processed, failed, ratePerSec: rate, elapsedMs: elapsed(),
        etaMs: etaReliable ? ((remaining - processed) / rate!) * 1000 : null,
        currentImageId: lastOk ? lastOk.id : c.progress.currentImageId
      })
    }
  }

  /** Stage 3 inputs: perceptual hashes for every photo, SHA-256 only where file sizes collide. */
  private async fingerprint(project: Project, elapsed: () => number) {
    const c = this.current!
    const pending = (this.db.prepare("SELECT COUNT(*) n FROM images WHERE project_id = ? AND meta_status = 'done' AND hash_status = 'pending'").get(project.id) as { n: number }).n
    this.emitProgress({ stage: 'fingerprints', processed: 0, total: pending, failed: 0, ratePerSec: null, etaMs: null })
    if (pending === 0) return
    const collide = new Set((this.db.prepare("SELECT size_bytes s FROM images WHERE project_id = ? AND meta_status != 'missing' GROUP BY size_bytes HAVING COUNT(*) > 1").all(project.id) as { s: number }[]).map((r) => r.s))
    this.log(project.id, 'info', `Fingerprinting ${pending.toLocaleString('en-IN')} photo(s) for duplicate detection (${collide.size.toLocaleString('en-IN')} file size(s) shared by several files will be byte-compared)…`)
    const save = this.db.prepare("UPDATE images SET hash_status = 'done', phash = ?, dhash = ?, pixel_sig = ?, sha256 = COALESCE(?, sha256) WHERE id = ?")
    const fail = this.db.prepare("UPDATE images SET hash_status = 'failed' WHERE id = ?")
    let processed = 0
    let failed = 0
    let lastId = 0
    const t0 = Date.now()
    for (;;) {
      this.checkStop()
      const batch = this.db.prepare(`SELECT id, abs_path, thumb_path, size_bytes FROM images WHERE project_id = ? AND meta_status = 'done' AND hash_status = 'pending' AND id > ? ORDER BY id LIMIT 48`)
        .all(project.id, lastId) as { id: number; abs_path: string; thumb_path: string; size_bytes: number }[]
      if (batch.length === 0) break
      lastId = batch[batch.length - 1].id
      let res: { results: { id: number; ok: boolean; sha256?: string; phash?: string; dhash?: string; sig?: string; missing?: boolean; error?: string }[] }
      try {
        res = await this.engine.request('hash_images', { items: batch.map((b) => ({ id: b.id, path: b.abs_path, thumb_path: b.thumb_path, want_sha: collide.has(b.size_bytes) })), workers: this.workers }, 300000) as typeof res
      } catch (e) { throw new Error(`AI engine error: ${(e as Error).message}`) }
      if (res.results.some((r) => r.missing)) await this.assertSourcesReachable(project)
      this.db.exec('BEGIN')
      try {
        for (const r of res.results) {
          if (r.ok) save.run(r.phash!, r.dhash!, Buffer.from(r.sig!, 'base64'), r.sha256 ?? null, r.id)
          else { fail.run(r.id); failed++ }
        }
        this.db.exec('COMMIT')
      } catch (e) { this.db.exec('ROLLBACK'); throw e }
      for (const r of res.results.filter((x) => !x.ok).slice(0, 2)) this.log(project.id, 'warning', `Fingerprint failed for photo #${r.id}: ${r.error}`)
      processed += batch.length
      const rate = processed / Math.max(0.001, (Date.now() - t0) / 1000)
      updateJob(this.db, c.jobId, { processed, failed, elapsedMs: elapsed() })
      this.emitProgress({ processed, failed, ratePerSec: rate, elapsedMs: elapsed(), etaMs: processed >= 144 ? ((pending - processed) / rate) * 1000 : null, currentImageId: batch[batch.length - 1].id, currentFile: null })
    }
  }

  /**
   * Phase 4: faces (YuNet), face embeddings (SFace) and scene embeddings (DINOv2) per photo, then anonymous
   * person clusters. When the models are not installed the stage is skipped with a warning and grouping
   * falls back to hashes only; nothing is guessed.
   */
  private async analyzeFaces(project: Project, elapsed: () => number) {
    const c = this.current!
    // A RAW file with a JPEG twin is the same shot: grouping already uses the JPEG, so analysing the RAW is wasted work.
    const skipped = Number(this.db.prepare(`UPDATE images SET face_status = 'skipped' WHERE project_id = ? AND face_status = 'pending' AND is_raw = 1
      AND EXISTS (SELECT 1 FROM images j WHERE j.project_id = images.project_id AND j.companion_key = images.companion_key AND j.is_raw = 0 AND j.meta_status != 'missing')`).run(project.id).changes)
    if (skipped) this.log(project.id, 'info', `${skipped.toLocaleString('en-IN')} RAW file(s) share a shot with a JPEG; faces are read from the JPEG.`)
    const pending = (this.db.prepare("SELECT COUNT(*) n FROM images WHERE project_id = ? AND meta_status = 'done' AND face_status = 'pending'").get(project.id) as { n: number }).n
    this.emitProgress({ stage: 'faces', processed: 0, total: pending, failed: 0, ratePerSec: null, etaMs: null })
    if (pending > 0) {
      this.log(project.id, 'info', `Detecting faces and computing embeddings for ${pending.toLocaleString('en-IN')} photo(s)…`)
      let processed = 0, failed = 0, faces = 0, lastId = 0
      const t0 = Date.now()
      for (;;) {
        this.checkStop()
        const batch = this.db.prepare("SELECT id, abs_path FROM images WHERE project_id = ? AND meta_status = 'done' AND face_status = 'pending' AND id > ? ORDER BY id LIMIT 8")
          .all(project.id, lastId) as { id: number; abs_path: string }[]
        if (batch.length === 0) break
        lastId = batch[batch.length - 1].id
        this.emitProgress({ currentFile: path.basename(batch[0].abs_path) })
        let res: { results: FaceResult[] }
        try {
          res = await this.engine.request('analyze_faces', { items: batch.map((b) => ({ id: b.id, path: b.abs_path })), workers: Math.min(3, this.workers) }, 300000) as typeof res
        } catch (e) { throw new Error(`AI engine error: ${(e as Error).message}`) }
        if (res.results.some((r) => r.models_missing)) {
          this.log(project.id, 'warning', 'AI models are not installed, so face-aware grouping was skipped. Install them in Settings → AI Engine and process again.')
          return
        }
        if (res.results.some((r) => r.missing)) await this.assertSourcesReachable(project)
        const saved = saveFaceResults(this.db, project.id, res.results)
        failed += saved.failed
        faces += res.results.reduce((n, r) => n + (r.faces?.length ?? 0), 0)
        for (const r of res.results.filter((x) => !x.ok).slice(0, 2)) this.log(project.id, 'warning', `Face analysis failed for photo #${r.id}: ${r.error}`)
        processed += batch.length
        const rate = processed / Math.max(0.001, (Date.now() - t0) / 1000)
        updateJob(this.db, c.jobId, { processed, failed, elapsedMs: elapsed() })
        this.emitProgress({ processed, failed, ratePerSec: rate, elapsedMs: elapsed(), etaMs: processed >= 24 ? ((pending - processed) / rate) * 1000 : null, currentImageId: batch[batch.length - 1].id, currentFile: null })
      }
      this.log(project.id, 'success', `Found ${faces.toLocaleString('en-IN')} face(s) in ${processed.toLocaleString('en-IN')} photo(s)${failed ? ` (${failed} could not be analysed)` : ''}.`)
    }
  }

  /**
   * Phase 5: measured quality per photo (sharpness, exposure, noise) and per face (sharpness, exposure,
   * eye state from MediaPipe blendshapes). Uses the stored face boxes. Measurements only; scoring is separate.
   */
  private async analyzeQuality(project: Project, elapsed: () => number) {
    const c = this.current!
    const pending = (this.db.prepare("SELECT COUNT(*) n FROM images WHERE project_id = ? AND meta_status = 'done' AND face_status IN ('done', 'failed') AND quality_status = 'pending'").get(project.id) as { n: number }).n
    this.emitProgress({ stage: 'quality', processed: 0, total: pending, failed: 0, ratePerSec: null, etaMs: null })
    if (pending === 0) return
    this.log(project.id, 'info', `Measuring sharpness, exposure and eyes for ${pending.toLocaleString('en-IN')} photo(s)…`)
    let processed = 0, failed = 0, lastId = 0
    const t0 = Date.now()
    for (;;) {
      this.checkStop()
      const batch = qualityBatch(this.db, project.id, lastId, 8)
      if (batch.length === 0) break
      lastId = batch[batch.length - 1].id
      this.emitProgress({ currentFile: path.basename(batch[0].path) })
      let res: { results: QualityResult[] }
      try {
        res = await this.engine.request('analyze_quality', { items: batch, workers: Math.min(3, this.workers) }, 300000) as typeof res
      } catch (e) { throw new Error(`AI engine error: ${(e as Error).message}`) }
      if (res.results.some((r) => r.models_missing)) {
        this.log(project.id, 'warning', 'The eye-state model is not installed, so quality analysis was skipped. Install AI models in Settings → AI Engine and process again.')
        return
      }
      if (res.results.some((r) => r.missing)) await this.assertSourcesReachable(project)
      failed += saveQualityResults(this.db, project.id, res.results).failed
      for (const r of res.results.filter((x) => !x.ok).slice(0, 2)) this.log(project.id, 'warning', `Quality analysis failed for photo #${r.id}: ${r.error}`)
      processed += batch.length
      const rate = processed / Math.max(0.001, (Date.now() - t0) / 1000)
      updateJob(this.db, c.jobId, { processed, failed, elapsedMs: elapsed() })
      this.emitProgress({ processed, failed, ratePerSec: rate, elapsedMs: elapsed(), etaMs: processed >= 24 ? ((pending - processed) / rate) * 1000 : null, currentImageId: batch[batch.length - 1].id, currentFile: null })
    }
    this.log(project.id, 'success', `Measured quality for ${processed.toLocaleString('en-IN')} photo(s)${failed ? ` (${failed} could not be analysed)` : ''}.`)
  }

  /**
   * Person recognition (ArcFace) for faces found before the model was installed: re-reads those photos and embeds the
   * stored faces (nothing is detected again). New photos get their embeddings during face analysis. Skipped with a
   * note when the model is not installed.
   */
  private async identifyFaces(project: Project, elapsed: () => number) {
    const c = this.current!
    const pending = identifyPending(this.db, project.id)
    if (pending === 0) return
    this.emitProgress({ stage: 'people', processed: 0, total: pending, failed: 0, ratePerSec: null, etaMs: null })
    this.log(project.id, 'info', `Recognising people in ${pending.toLocaleString('en-IN')} photo(s) with a face big enough to recognise. RAW twins use their JPEG; photos without such a face are skipped.`)
    let processed = 0, failed = 0, lastId = 0
    const t0 = Date.now()
    for (;;) {
      this.checkStop()
      const batch = identifyBatch(this.db, project.id, lastId, 8)
      if (batch.length === 0) break
      lastId = batch[batch.length - 1].id
      this.emitProgress({ currentFile: path.basename(batch[0].path) })
      let res: { results: { id: number; ok: boolean; faces?: { id: number; arc: string }[]; error?: string; missing?: boolean; models_missing?: boolean }[] }
      try {
        res = await this.engine.request('identify_faces', { items: batch, workers: Math.min(3, this.workers) }, 300000) as typeof res
      } catch (e) { throw new Error(`AI engine error: ${(e as Error).message}`) }
      if (res.results.some((r) => r.models_missing)) {
        this.log(project.id, 'warning', 'The person-recognition model is not installed, so people were matched by clustering only. Install AI models in Settings → AI Engine and process again.')
        return
      }
      if (res.results.some((r) => r.missing)) await this.assertSourcesReachable(project)
      failed += saveIdentifyResults(this.db, res.results, new Map(batch.map((b) => [b.id, b.faces.map((f) => f.id)]))).failed
      for (const r of res.results.filter((x) => !x.ok).slice(0, 2)) this.log(project.id, 'warning', `Person recognition failed for photo #${r.id}: ${r.error}`)
      processed += batch.length
      const rate = processed / Math.max(0.001, (Date.now() - t0) / 1000)
      updateJob(this.db, c.jobId, { processed, failed, elapsedMs: elapsed() })
      this.emitProgress({ processed, failed, ratePerSec: rate, elapsedMs: elapsed(), etaMs: processed >= 24 ? ((pending - processed) / rate) * 1000 : null, currentImageId: batch[batch.length - 1].id, currentFile: null })
    }
    this.log(project.id, 'success', `Recognised people in ${processed.toLocaleString('en-IN')} photo(s)${failed ? ` (${failed} could not be read)` : ''}.`)
  }

  /**
   * Groups exact duplicates, visually identical copies and repeated shots, and rebuilds person clusters.
   * The CPU-heavy parts run in a worker thread; only DB reads/writes happen on the main thread.
   * User-edited groups are preserved.
   */
  async group(projectId: number): Promise<void> {
    const sensitivity = getPreferences(this.db).similaritySensitivity
    if (this.current?.projectId === projectId) this.emitProgress({ stage: 'grouping', processed: 0, total: null, etaMs: null, ratePerSec: null })
    const t = Date.now()
    const ci = loadClusterInput(this.db, projectId)
    const people = writePersonClusters(this.db, projectId, ci.rows, await this.runner.cluster(ci.input))
    if (people) this.log(projectId, 'info', `${people.toLocaleString('en-IN')} recurring (anonymous) people identified in this project.`)
    const labelled = applyReferenceLabels(this.db, projectId) // also adds loose faces to named people
    if (labelled) this.log(projectId, 'info', `${labelled} ${labelled === 1 ? 'person' : 'people'} matched to your reference photos (bride, groom, family).`)
    const attached = (this.db.prepare('SELECT COUNT(*) n FROM faces WHERE project_id = ? AND attached = 1').get(projectId) as { n: number }).n
    if (attached) this.log(projectId, 'info', `${attached.toLocaleString('en-IN')} more face(s) recognised as people you named (turned or smaller faces).`)
    const items = loadDupItems(this.db, projectId)
    const groups = await this.runner.group(items, sensitivity)
    replaceAutoGroups(this.db, projectId, groups)
    const moments = replaceMoments(this.db, projectId, await this.runner.moments(loadMomentItems(this.db, projectId)))
    const n = groupCounts(this.db, projectId)
    this.log(projectId, 'success', `Grouping (${sensitivity}) found ${n.exact.groups} exact-duplicate, ${n.identical.groups} visually-identical and ${n.similar.groups} similar-shot group(s) in ${moments} moment(s); ${n.needsReview} need review. (${items.length.toLocaleString('en-IN')} photos, ${Date.now() - t} ms${this.runner.usesWorker ? ', worker thread' : ''})`)
    if (this.current?.projectId === projectId) this.emitProgress({ processed: items.length, total: items.length })
  }
}
