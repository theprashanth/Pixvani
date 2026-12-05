/**
 * Phase 8: export the kept originals to the project's destination.
 *
 * - Sources are only read. Each photo is copied to a hidden part file while its SHA-256 is computed, the part file is
 *   read back and hashed again, and only a matching copy is renamed into place (modification time preserved).
 * - Nothing in the destination is overwritten: an identical file already there counts as exported ("skipped"), a
 *   different file with the same name makes the copy "name (2).ext".
 * - Progress is stored per photo (migration 011), so a paused, failed or interrupted export resumes where it stopped.
 * - Lightroom metadata (migration 012, options per export): an .xmp sidecar beside each proprietary RAW copy, and
 *   optionally XMP written into the JPEG copies. An embedded copy is only kept if putting its old XMP segment back
 *   gives bytes with the original's SHA-256, so the copy differs from the original by that one segment only.
 */
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { access, mkdir, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { EventEmitter } from 'node:events'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import type { ExportOptions, ExportPlan, ExportProgress, ExportRecord, PersonLabel, RawPairs } from '@shared/types'
import type { Db } from '../../../../database/connection'
import { getProject } from '../../../../database/repositories/projects'
import { computeSelection, keptFiles, listReviewPhotos, projectMode } from '../../../../database/repositories/selection'
import {
  createExport, doneBytes, finishItem, getExport, pendingItems, resumableExport, retryFailed, setExportStatus
} from '../../../../database/repositories/exports'
import { validateDestination } from './destination'
import { isWithin } from './paths'
import { buildReport, reportCsv, reportHtml } from './reports'
import { embedXmpInJpeg, isJpeg, needsSidecar, restoreJpeg, sidecarRel, sidecarXmp, type EmbedResult, type PhotoMeta } from './xmp'

export const REPORT_CSV = 'Pixvani report.csv'
export const REPORT_HTML = 'Pixvani report.html'

export async function hashFile(p: string): Promise<string> {
  const h = createHash('sha256')
  await pipeline(createReadStream(p), async function* (src) { for await (const c of src) h.update(c as Buffer) })
  return h.digest('hex')
}

const exists = async (p: string) => { try { await access(p); return true } catch { return false } }

/** "IMG_1.JPG" → "IMG_1 (2).JPG" */
export function withSuffix(p: string, n: number): string {
  const ext = path.extname(p)
  return `${p.slice(0, p.length - ext.length)} (${n})${ext}`
}

/** Safe relative path inside the export folder: forward slashes, no "..", no empty or hidden-dot segments. */
export function safeRel(rel: string): string {
  const parts = rel.split(/[\\/]+/).filter((s) => s && s !== '.' && s !== '..').map((s) => s.replace(/[<>:"|?*\u0000-\u001f]/g, '_'))
  if (!parts.length) throw new Error('Empty file name')
  return parts.join('/')
}

export function exportFolderName(projectName: string): string {
  const clean = projectName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim() || 'Project'
  return `${clean} – Pixvani selection`
}

export interface CopyResult {
  status: 'copied' | 'skipped'; finalRel: string; sha256: string
  /** Set when a transform was given: whether the copy carries it, or why not. */
  embedded?: boolean; note?: string
}
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')

/**
 * Copies one original into root/rel with verification. Never overwrites an existing file.
 * `transform` (JPEG XMP) changes the copy only: its result must restore to the original's SHA-256, or the copy is
 * written unchanged. An existing file counts as already exported if it matches the plain or the transformed bytes.
 */
export async function copyVerified(src: string, root: string, rel: string, transform?: (buf: Buffer) => EmbedResult): Promise<CopyResult> {
  const target = path.join(root, ...rel.split('/'))
  if (!isWithin(target, root)) throw new Error('Path escapes the export folder')
  await mkdir(path.dirname(target), { recursive: true })
  const part = path.join(path.dirname(target), `.${path.basename(target)}.pixvani-part`)
  const st = await stat(src)
  const h = createHash('sha256')
  try {
    await pipeline(createReadStream(src), new Transform({ transform(c, _e, cb) { h.update(c); cb(null, c) } }), createWriteStream(part, { flags: 'w' }))
    const srcHash = h.digest('hex')
    if ((await hashFile(part)) !== srcHash) throw new Error('Copy verification failed: the copy differs from the original (checksum mismatch).')
    let embedded: boolean | undefined, note: string | undefined, embHash: string | null = null, embSize = -1
    if (transform) {
      const buf = await readFile(part)
      const r = transform(buf)
      if (!r.ok) { embedded = false; note = `skipped: ${r.reason}` }
      else if (sha(restoreJpeg(r.buf, r)) !== srcHash) { embedded = false; note = 'skipped: the metadata could not be added safely' }
      else {
        embHash = sha(r.buf); embSize = r.buf.length
        await writeFile(part, r.buf)
        if ((await hashFile(part)) !== embHash) throw new Error('Copy verification failed: the copy with metadata could not be written correctly.')
        embedded = true
      }
    }
    const extra = transform ? { embedded, note } : {}
    const relOf = (f: string) => path.relative(root, f).split(path.sep).join('/')
    let final = target
    for (let n = 2; await exists(final); n++) {
      const fs = await stat(final)
      if (fs.size === st.size || fs.size === embSize) {
        const h = await hashFile(final)
        // Already there: from an earlier run (plain or with metadata) or a crash before progress was saved.
        if (h === srcHash || (embHash && h === embHash)) {
          await rm(part, { force: true })
          return { status: 'skipped', finalRel: relOf(final), sha256: srcHash, ...(transform ? { embedded: h === embHash, note: h === embHash ? undefined : 'skipped: an identical copy without metadata was already there' } : {}) }
        }
      }
      final = withSuffix(target, n)
    }
    await utimes(part, st.atime, st.mtime)
    await rename(part, final)
    return { status: 'copied', finalRel: relOf(final), sha256: srcHash, ...extra }
  } catch (e) {
    await rm(part, { force: true }).catch(() => undefined)
    throw e
  }
}

/** Writes the .xmp sidecar for a RAW copy. Never overwrites: an identical file is fine, a different one is left alone. */
export async function writeSidecar(root: string, copyRel: string, xml: string): Promise<string> {
  const target = path.join(root, ...sidecarRel(copyRel).split('/'))
  if (!isWithin(target, root)) throw new Error('Path escapes the export folder')
  try {
    await writeFile(target, xml, { flag: 'wx' })
    return 'sidecar'
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') return `skipped: ${(e as Error).message}`
    return (await readFile(target, 'utf8')) === xml ? 'sidecar' : 'skipped: a different .xmp file is already there'
  }
}

/** Per-photo metadata for Lightroom: favourite, worth a check, people and shot group. */
export function photoMeta(db: Db, projectId: number): Map<number, PhotoMeta> {
  const people = new Map<number, PersonLabel[]>()
  for (const r of db.prepare(`SELECT DISTINCT f.image_id id, c.label FROM faces f JOIN person_clusters c ON c.id = f.cluster_id
    JOIN images i ON i.id = f.image_id WHERE i.project_id = ? AND c.label IS NOT NULL`).all(projectId) as { id: number; label: PersonLabel }[]) {
    people.set(r.id, [...(people.get(r.id) ?? []), r.label])
  }
  return new Map(listReviewPhotos(db, projectId).map((p) => [p.imageId, { favourite: p.favourite, review: p.selection.review, people: people.get(p.imageId) ?? [], groupId: p.groupId, rating: p.rating, color: p.color }]))
}

class Stop extends Error { constructor(public reason: 'pause' | 'cancel' | 'disconnected', msg: string = reason) { super(msg) } }

export class ExportManager extends EventEmitter {
  private cur: { progress: ExportProgress; stop: 'pause' | 'cancel' | null } | null = null
  constructor(private db: Db) { super() }

  active(): ExportProgress | null { return this.cur?.progress ?? null }

  /** What an export would do now (or a resume of the unfinished one). */
  async plan(projectId: number, pairs: RawPairs = 'both'): Promise<ExportPlan> {
    const p = getProject(this.db, projectId)
    if (!p) throw new Error('Project not found')
    const resumable = resumableExport(this.db, projectId)
    const sel = computeSelection(this.db, projectId)
    const { ids: keep, pairs: pairCount } = keptFiles(this.db, projectId, pairs)
    const undecided = [...sel.values()].filter((d) => d.decision === 'undecided').length
    const bytes = keep.length ? (this.db.prepare('SELECT COALESCE(SUM(size_bytes), 0) b FROM images WHERE id IN (SELECT value FROM json_each(?))').get(JSON.stringify(keep)) as { b: number }).b : 0
    const v = await validateDestination(p.destinationPath, p.sources.map((s) => s.path))
    const problems = [...v.problems], warnings = v.warnings.filter((w) => !w.startsWith('The folder already contains'))
    if (!keep.length) problems.push('No photos are kept, so there is nothing to export.')
    if (v.freeBytes != null && v.freeBytes < bytes * 1.02) problems.push(`Not enough free space on the destination: ${Math.round(bytes / 1e9 * 10) / 10} GB needed.`)
    if (undecided) warnings.push(`${undecided} photo(s) are waiting for your choice (Manual mode) and will not be exported.`)
    let folder = path.join(p.destinationPath, exportFolderName(p.name))
    for (let n = 2; await exists(folder); n++) folder = withSuffix(path.join(p.destinationPath, exportFolderName(p.name)), n)
    return { projectId, count: keep.length, bytes, folder, freeBytes: v.freeBytes, problems, warnings, undecided, resumable, pairs: pairCount }
  }

  /** Starts a new export of the current selection, or resumes `resumeId`. Resolves when the export has started. */
  async start(projectId: number, resumeId?: number, opts: ExportOptions = { xmpSidecars: true, xmpEmbed: false }): Promise<ExportRecord> {
    if (this.cur) throw new Error('An export is already running.')
    const p = getProject(this.db, projectId)!
    let id: number
    if (resumeId) {
      const r = getExport(this.db, resumeId)
      if (!r || r.projectId !== projectId || r.status === 'done' || r.status === 'cancelled') throw new Error('This export cannot be resumed.')
      id = r.id
      retryFailed(this.db, id)
      setExportStatus(this.db, id, 'running')
    } else {
      const plan = await this.plan(projectId, opts.pairs)
      if (plan.problems.length) throw new Error(plan.problems.join(' '))
      const sources = new Map(p.sources.map((s) => [s.id, s.path]))
      const multi = p.sources.length > 1
      const keep = keptFiles(this.db, projectId, opts.pairs).ids
      const rows = this.db.prepare('SELECT id, source_id sourceId, rel_path relPath, size_bytes bytes FROM images WHERE id IN (SELECT value FROM json_each(?)) ORDER BY capture_time IS NULL, capture_time, rel_path')
        .all(JSON.stringify(keep)) as { id: number; sourceId: number; relPath: string; bytes: number }[]
      const items = rows.map((r) => ({ imageId: r.id, bytes: r.bytes, relDest: safeRel(multi ? `${path.basename(sources.get(r.sourceId) ?? 'source')}/${r.relPath}` : r.relPath) }))
      await mkdir(plan.folder, { recursive: true })
      id = createExport(this.db, projectId, plan.folder, projectMode(this.db, projectId), items, opts)
    }
    const rec = getExport(this.db, id)!
    this.cur = { stop: null, progress: { exportId: id, projectId, state: 'running', total: rec.total, copied: rec.copied, skipped: rec.skipped, failed: 0, bytesDone: doneBytes(this.db, id), totalBytes: rec.totalBytes, currentFile: null, etaMs: null, message: null } }
    void this.run(rec, p.name)
    return rec
  }

  pause() { if (this.cur) { this.cur.stop = 'pause'; this.update({ state: 'pausing' }) } }
  cancel() { if (this.cur) { this.cur.stop = 'cancel'; this.update({ state: 'cancelling' }) } }

  private update(patch: Partial<ExportProgress>) {
    if (!this.cur) return
    this.cur.progress = { ...this.cur.progress, ...patch }
    this.emit('progress', this.cur.progress)
  }

  private async run(rec: ExportRecord, projectName: string) {
    const t0 = Date.now(), b0 = this.cur!.progress.bytesDone
    const root = rec.folder
    const meta = rec.xmpSidecars || rec.xmpEmbed ? photoMeta(this.db, rec.projectId) : new Map<number, PhotoMeta>()
    const none: PhotoMeta = { favourite: false, review: false, people: [], groupId: null }
    try {
      for (;;) {
        const batch = pendingItems(this.db, rec.id)
        if (!batch.length) break
        for (const it of batch) {
          if (this.cur!.stop) throw new Stop(this.cur!.stop)
          if (!(await exists(root))) throw new Stop('disconnected', 'The destination drive is not available.')
          this.update({ currentFile: it.filename })
          if (!(await exists(it.absPath))) {
            const srcRoot = getProject(this.db, rec.projectId)?.sources.find((s) => isWithin(it.absPath, s.path))?.path
            if (srcRoot && !(await exists(srcRoot))) throw new Stop('disconnected', 'The source drive is not available.')
            finishItem(this.db, rec.id, it.imageId, { status: 'failed', error: 'The original file is missing.' })
            this.update({ failed: this.cur!.progress.failed + 1 })
            continue
          }
          try {
            const m = meta.get(it.imageId) ?? none
            const embed = rec.xmpEmbed && isJpeg(it.filename)
            const r = await copyVerified(it.absPath, root, it.relDest, embed ? (b) => embedXmpInJpeg(b, m) : undefined)
            // The sidecar is written before progress is saved, so a resume (copy "skipped") still writes it.
            const note = embed ? (r.embedded ? 'embedded' : r.note ?? 'none')
              : rec.xmpSidecars && needsSidecar(it.filename) ? await writeSidecar(root, r.finalRel, sidecarXmp(m)) : 'none'
            finishItem(this.db, rec.id, it.imageId, { status: r.status, finalRel: r.finalRel, sha256: r.sha256, meta: note })
            const done = this.cur!.progress.bytesDone + it.sizeBytes
            const rate = (done - b0) / Math.max(1, Date.now() - t0)
            this.update({ [r.status]: this.cur!.progress[r.status] + 1, bytesDone: done, etaMs: rate > 0 ? Math.round((rec.totalBytes - done) / rate) : null })
          } catch (e) {
            const code = (e as NodeJS.ErrnoException).code
            if (code === 'ENOSPC') throw new Error('The destination drive is full. Free some space and resume the export.')
            if (code === 'ENOENT' && !(await exists(root))) throw new Stop('disconnected', 'The destination drive is not available.')
            finishItem(this.db, rec.id, it.imageId, { status: 'failed', error: (e as Error).message })
            this.update({ failed: this.cur!.progress.failed + 1 })
          }
        }
      }
      // Reports beside the photos: every photo of the project with its decision, reason and where it was copied.
      const report = buildReport(this.db, rec.projectId, rec.id)
      const csv = path.join(root, REPORT_CSV), html = path.join(root, REPORT_HTML)
      await writeFile(csv, reportCsv(report))
      await writeFile(html, reportHtml(report, projectName))
      setExportStatus(this.db, rec.id, 'done', { reportCsv: csv, reportHtml: html })
      const p = this.cur!.progress
      this.update({ state: 'done', currentFile: null, etaMs: 0, message: p.failed ? `${p.failed} photo(s) could not be copied; see the report.` : null })
    } catch (e) {
      if (e instanceof Stop) {
        const status = e.reason === 'cancel' ? 'cancelled' : 'paused'
        setExportStatus(this.db, rec.id, status, { error: e.reason === 'disconnected' ? e.message : null })
        this.update({ state: e.reason === 'disconnected' ? 'disconnected' : status, currentFile: null, etaMs: null, message: e.reason === 'disconnected' ? `${e.message} Progress is saved; reconnect and resume.` : null })
      } else {
        setExportStatus(this.db, rec.id, 'failed', { error: (e as Error).message })
        this.update({ state: 'failed', currentFile: null, etaMs: null, message: (e as Error).message })
      }
    } finally {
      const last = this.cur?.progress
      this.cur = null
      this.emit('finished', last)
    }
  }
}
