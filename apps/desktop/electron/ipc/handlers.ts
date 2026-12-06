import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { copyFile, mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { existsSync } from 'node:fs'
import { z } from 'zod'
import { IPC } from '@shared/contracts/ipc'
import type { AppNotification, PersonLabel, Result } from '@shared/types'
import type { Db } from '../../../../database/connection'
import { getPreferences, setPreferences } from '../../../../database/repositories/preferences'
import {
  createProject, getProject, listProjects, removeProject, renameProject, setProjectArchived, setProjectDestination
} from '../../../../database/repositories/projects'
import { getDashboardStats } from '../../../../database/repositories/stats'
import { addNotification, listNotifications, markAllNotificationsRead } from '../../../../database/repositories/notifications'
import { AuthorizedRoots } from '../services/paths'
import { scanFolder } from '../services/folderScan'
import { validateDestination } from '../services/destination'
import { listVolumes, volumeFor } from '../services/storage'
import type { EngineManager } from '../services/engine'
import type { ProcessingManager } from '../services/processing'
import type { ExportManager } from '../services/export'
import { getExport, listExports } from '../../../../database/repositories/exports'
import { clearThumbnails, listImages, scanSummary } from '../../../../database/repositories/images'
import { listJobEvents } from '../../../../database/repositories/jobs'
import { confirmGroup, dismissGroup, getGroup, groupCounts, listGroups, mergeGroups, removeFromGroup, resetGroup, setRepresentative, splitGroup, uniqueCount } from '../../../../database/repositories/groups'
import { listCameras, setCameraOffset } from '../../../../database/repositories/cameras'
import { clearFacialData, faceStats, facesForImages, facesOfPerson, listPeople, setPersonLabel } from '../../../../database/repositories/faces'
import type { ModelManager } from '../services/models'
import { listMoments, momentCount } from '../../../../database/repositories/moments'
import { answerSuggestions, listSuggestions } from '../../../../database/repositories/suggestions'
import { clearOverrides, listGroupsToCheck, listReviewPhotos, setFavourite, setMark, selectionSummary, setOverride, setOverrides, setProjectMode } from '../../../../database/repositories/selection'
import { addReference, applyReferenceLabels, conflictingReference, listReferences, removeReference } from '../../../../database/repositories/references'
import { readdir, stat as fsStat } from 'node:fs/promises'
import * as v from './validators'

export interface HandlerContext {
  db: Db
  engine: EngineManager
  processing: ProcessingManager
  thumbsDir: string
  roots: AuthorizedRoots
  mediaDir: string
  /** Face crops of reference photos: refs/<project>/<file>.jpg */
  refsDir: string
  isTrustedSender: (e: IpcMainInvokeEvent) => boolean
  dbPath: string
  models: ModelManager
  exporter: ExportManager
}

export function broadcast(channel: string, payload: unknown) {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, payload)
}

export function registerHandlers(ctx: HandlerContext) {
  const { db, engine, roots } = ctx

  const handle = <A extends unknown[], T>(channel: string, fn: (...args: A) => Promise<T> | T) => {
    ipcMain.handle(channel, async (event, ...args): Promise<Result<T>> => {
      if (!ctx.isTrustedSender(event)) return { ok: false, error: 'Untrusted sender' }
      try {
        return { ok: true, data: await fn(...(args as A)) }
      } catch (e) {
        const msg = e instanceof z.ZodError ? e.issues.map((i) => i.message).join('; ') : (e as Error).message
        return { ok: false, error: msg }
      }
    })
  }

  /** Best effort: a notification that can't be stored (e.g. while quitting) is logged, never fatal. */
  const notify = (level: AppNotification['level'], title: string, body: string | null = null) => {
    try {
      const n = addNotification(db, level, title, body)
      broadcast(IPC.notificationsNew, n)
      return n
    } catch (e) {
      console.error(`Notification not stored (${title}):`, (e as Error).message)
      return null
    }
  }

  // Paths already stored in projects were authorised when the project was created.
  for (const p of listProjects(db, { includeArchived: true })) {
    for (const s of p.sources) void roots.add(s.path)
    void roots.add(p.destinationPath)
  }
  const prefs0 = getPreferences(db)
  if (prefs0.defaultSourceFolder) void roots.add(prefs0.defaultSourceFolder)
  if (prefs0.defaultDestinationFolder) void roots.add(prefs0.defaultDestinationFolder)

  handle(IPC.appInfo, () => {
    const sqlite = (db.prepare('SELECT sqlite_version() v').get() as { v: string }).v
    return {
      version: app.getVersion(), electron: process.versions.electron, node: process.versions.node, sqlite,
      platform: process.platform, arch: process.arch, userDataPath: app.getPath('userData'), databasePath: ctx.dbPath
    }
  })

  handle(IPC.appOpenLegal, async (raw: unknown) => {
    const which = z.enum(['notices', 'licences']).parse(raw)
    // Packaged: copied into Resources by electron-builder. Dev: the repo's docs and the generated notices.
    const base = app.isPackaged ? process.resourcesPath : app.getAppPath()
    const file = app.isPackaged
      ? path.join(base, which === 'notices' ? 'THIRD_PARTY_NOTICES.txt' : 'LICENCES.md')
      : path.join(base, which === 'notices' ? 'build/notices/THIRD_PARTY_NOTICES.txt' : 'docs/LICENCES.md')
    if (!existsSync(file)) throw new Error(which === 'notices' ? 'Notices are generated when the app is packaged.' : 'Licence review not found.')
    const err = await shell.openPath(file)
    if (err) throw new Error(err)
    return true as const
  })

  handle(IPC.prefsGet, () => getPreferences(db))
  handle(IPC.prefsSet, async (patch: unknown) => {
    const p = v.preferencesPatch.parse(patch)
    if (p.defaultSourceFolder) await roots.assert(p.defaultSourceFolder)
    if (p.defaultDestinationFolder) await roots.assert(p.defaultDestinationFolder)
    return setPreferences(db, p)
  })
  handle(IPC.prefsChooseHero, async () => {
    const win = BrowserWindow.getFocusedWindow()
    const opts = { title: 'Choose a hero banner photo', properties: ['openFile' as const], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled || !res.filePaths[0]) return null
    const src = res.filePaths[0]
    await mkdir(ctx.mediaDir, { recursive: true })
    const name = `hero-${Date.now()}${path.extname(src).toLowerCase()}`
    await copyFile(src, path.join(ctx.mediaDir, name)) // copy: the user's original is never modified
    const old = getPreferences(db).heroImagePath
    if (old) await rm(path.join(ctx.mediaDir, path.basename(old)), { force: true })
    return setPreferences(db, { heroImagePath: name })
  })
  handle(IPC.prefsClearHero, async () => {
    const old = getPreferences(db).heroImagePath
    if (old) await rm(path.join(ctx.mediaDir, path.basename(old)), { force: true })
    return setPreferences(db, { heroImagePath: null })
  })

  handle(IPC.dashboardStats, () => getDashboardStats(db))

  handle(IPC.projectsList, (opts?: unknown) => {
    const o = z.object({ includeArchived: z.boolean().optional() }).optional().parse(opts)
    return listProjects(db, { includeArchived: o?.includeArchived })
  })
  handle(IPC.projectsGet, (id: unknown) => {
    const p = getProject(db, v.id.parse(id))
    if (!p) throw new Error('Project not found')
    return p
  })
  handle(IPC.projectsCreate, async (raw: unknown) => {
    const input = v.createProjectInput.parse(raw)
    const sources = await Promise.all(input.sources.map(async (s) => ({ ...s, path: await roots.assert(s.path) })))
    const dest = await roots.assert(input.destinationPath)
    const uniq = new Set(sources.map((s) => s.path))
    if (uniq.size !== sources.length) throw new Error('The same source folder was added twice.')
    const validation = await validateDestination(dest, sources.map((s) => s.path))
    if (validation.problems.length) throw new Error(validation.problems.join(' '))
    const volumes = await listVolumes()
    const meta: Record<string, { volumePath: string | null; photoCount: number | null; totalBytes: number | null }> = {}
    for (const s of sources) {
      const scan = await scanFolder(s.path, { recursive: s.recursive, exclude: [dest] })
      meta[s.path] = { volumePath: volumeFor(s.path, volumes), photoCount: scan.photoCount, totalBytes: scan.totalBytes }
    }
    const project = createProject(db, { ...input, sources, destinationPath: dest }, meta)
    notify('success', `Project “${project.name}” created`, `${project.totalPhotos.toLocaleString()} photos found in ${sources.length} source folder(s).`)
    return project
  })
  handle(IPC.projectsRename, (id: unknown, name: unknown) => renameProject(db, v.id.parse(id), z.string().trim().min(1).max(120).parse(name)))
  handle(IPC.projectsSetDest, async (id: unknown, dest: unknown) => {
    const p = getProject(db, v.id.parse(id))
    if (!p) throw new Error('Project not found')
    if (ctx.exporter.active()?.projectId === p.id) throw new Error('Pause or cancel the export before changing the destination.')
    const d = await roots.assert(v.absPath.parse(dest))
    const check = await validateDestination(d, p.sources.map((s) => s.path))
    if (check.problems.length) throw new Error(check.problems[0])
    return setProjectDestination(db, p.id, d)
  })
  handle(IPC.projectsArchive, (id: unknown, archived: unknown) => setProjectArchived(db, v.id.parse(id), z.boolean().parse(archived)))
  handle(IPC.projectsRemove, async (id: unknown) => {
    const p = getProject(db, v.id.parse(id))
    if (!p) throw new Error('Project not found')
    if (ctx.processing.active()?.projectId === p.id) throw new Error('Pause or cancel processing before removing this project.')
    if (ctx.exporter.active()?.projectId === p.id) throw new Error('Pause or cancel the export before removing this project.')
    removeProject(db, p.id)
    await rm(path.join(ctx.thumbsDir, String(p.id)), { recursive: true, force: true })
    await rm(path.join(ctx.refsDir, String(p.id)), { recursive: true, force: true })
    notify('info', `Project “${p.name}” removed from Pixvani`, 'Your original photographs were not touched.')
    return true as const
  })
  const openPath = async (p: string) => {
    const err = await shell.openPath(p)
    if (err) throw new Error(err)
    return true as const
  }
  handle(IPC.projectsOpenSource, async (id: unknown) => {
    const p = getProject(db, v.id.parse(id))
    if (!p?.sources[0]) throw new Error('Project not found')
    return openPath(p.sources[0].path)
  })
  handle(IPC.projectsOpenDest, async (id: unknown) => {
    const p = getProject(db, v.id.parse(id))
    if (!p) throw new Error('Project not found')
    return openPath(p.destinationPath)
  })

  handle(IPC.fsPickFolder, async (raw: unknown) => {
    const o = v.pickFolderOpts.parse(raw)
    const win = BrowserWindow.getFocusedWindow()
    const props: ('openDirectory' | 'createDirectory')[] = ['openDirectory']
    if (o.createDirectory) props.push('createDirectory')
    const opts = { title: o.title, defaultPath: o.defaultPath, properties: props, buttonLabel: 'Select Folder' }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled || !res.filePaths[0]) return null
    return roots.add(res.filePaths[0])
  })
  handle(IPC.fsScanFolder, async (p: unknown, recursive: unknown) => {
    const dir = await roots.assert(v.absPath.parse(p))
    return scanFolder(dir, { recursive: z.boolean().parse(recursive) })
  })
  handle(IPC.fsValidateDest, async (dest: unknown, sources: unknown) => {
    const d = await roots.assert(v.absPath.parse(dest))
    const s = await Promise.all(z.array(v.absPath).max(20).parse(sources).map((x) => roots.assert(x)))
    return validateDestination(d, s)
  })

  handle(IPC.storageVolumes, () => listVolumes())

  handle(IPC.engineStatus, () => engine.getStatus())
  handle(IPC.engineRestart, () => engine.restart())
  handle(IPC.engineModels, () => ctx.models.list())
  handle(IPC.engineInstallModels, async () => {
    if (ctx.processing.active()) throw new Error('Wait for processing to finish or pause it first.')
    const list = await ctx.models.install((p) => broadcast(IPC.engineInstallProgress, p))
    await engine.restart()
    notify('success', 'AI models installed', 'Face detection and recognition models are verified and ready.')
    return list
  })

  const proc = ctx.processing
  handle(IPC.procStart, async (id: unknown) => { await proc.start(v.id.parse(id)); return true as const })
  handle(IPC.procPause, (id: unknown) => { proc.pause(v.id.parse(id)); return true as const })
  handle(IPC.procCancel, (id: unknown) => { proc.cancel(v.id.parse(id)); return true as const })
  handle(IPC.procRetry, async (id: unknown) => { await proc.start(v.id.parse(id), { retryFailed: true }); return true as const })
  handle(IPC.procActive, () => proc.active())
  handle(IPC.procSummary, (id: unknown) => scanSummary(db, v.id.parse(id)))
  handle(IPC.procLog, (id: unknown) => listJobEvents(db, v.id.parse(id)))
  handle(IPC.procImages, (id: unknown, opts: unknown) => {
    const o = z.object({
      offset: z.number().int().min(0), limit: z.number().int().min(1).max(500),
      status: z.enum(['pending', 'done', 'failed', 'unsupported', 'missing', 'problem']).optional()
    }).parse(opts)
    return listImages(db, v.id.parse(id), o)
  })

  const dupSummary = (pid: number) => {
    const s = scanSummary(db, pid)
    return { ...groupCounts(db, pid), moments: momentCount(db, pid), unique: uniqueCount(db, pid), fingerprinted: s.fingerprinted, fingerprintPending: Math.max(0, s.done - s.fingerprinted) }
  }
  const editable = (gid: unknown) => {
    const g = getGroup(db, v.id.parse(gid))
    if (!g) throw new Error('Group not found')
    if (proc.active()?.projectId === g.projectId) throw new Error('Wait for processing to finish before editing groups.')
    return g
  }
  const fresh = (gid: number) => getGroup(db, gid)!
  handle(IPC.groupsSummary, (id: unknown) => dupSummary(v.id.parse(id)))
  handle(IPC.groupsList, (id: unknown, opts: unknown) => {
    const o = z.object({ kind: z.enum(['exact', 'identical', 'similar', 'review']).optional(), offset: z.number().int().min(0), limit: z.number().int().min(1).max(200) }).parse(opts)
    // "To check" queue: uncertain groups and groups with a shot worth a check.
    return o.kind === 'review' ? listGroupsToCheck(db, v.id.parse(id), o.offset, o.limit) : listGroups(db, v.id.parse(id), o)
  })
  handle(IPC.groupsGet, (gid: unknown) => getGroup(db, v.id.parse(gid)))
  handle(IPC.groupsSetRep, (gid: unknown, iid: unknown) => { const g = editable(gid); setRepresentative(db, g.id, v.id.parse(iid)); return fresh(g.id) })
  handle(IPC.groupsConfirm, (gid: unknown) => { const g = editable(gid); confirmGroup(db, g.id); return fresh(g.id) })
  handle(IPC.groupsDismiss, (gid: unknown, d: unknown) => { const g = editable(gid); dismissGroup(db, g.id, z.boolean().parse(d)); return fresh(g.id) })
  handle(IPC.groupsRemoveMember, (gid: unknown, iid: unknown) => { const g = editable(gid); removeFromGroup(db, g.id, v.id.parse(iid)); return fresh(g.id) })
  handle(IPC.groupsReset, (gid: unknown) => { const g = editable(gid); resetGroup(db, g.id); return true as const })
  let regrouping = false
  handle(IPC.groupsRegroup, async (id: unknown) => {
    const pid = v.id.parse(id)
    if (proc.active()) throw new Error('Wait for processing to finish first.')
    if (regrouping) throw new Error('Grouping is already running.')
    regrouping = true
    try { await proc.group(pid) } finally { regrouping = false }
    return dupSummary(pid)
  })

  handle(IPC.camerasList, (id: unknown) => listCameras(db, v.id.parse(id)))
  handle(IPC.camerasSetOffset, async (id: unknown, key: unknown, s: unknown) => {
    const pid = v.id.parse(id)
    const k = z.string().min(1).max(300).parse(key)
    const offset = z.number().int().min(-7 * 86400).max(7 * 86400).parse(s)
    if (proc.active()) throw new Error('Wait for processing to finish first.')
    if (regrouping) throw new Error('Grouping is already running.')
    if (!listCameras(db, pid).some((c) => c.key === k)) throw new Error('Camera not found in this project.')
    setCameraOffset(db, pid, k, offset)
    // Moments and similar shots go by time: group again with the corrected times.
    regrouping = true
    try { await proc.group(pid) } finally { regrouping = false }
    return listCameras(db, pid)
  })

  handle(IPC.groupsMerge, (ids: unknown) => {
    const list = z.array(v.id).min(2).max(50).parse(ids)
    list.forEach((g) => editable(g))
    return fresh(mergeGroups(db, list))
  })
  handle(IPC.groupsSplit, (gid: unknown, ids: unknown) => {
    const g = editable(gid)
    return fresh(splitGroup(db, g.id, z.array(v.id).min(1).max(500).parse(ids)))
  })

  handle(IPC.momentsList, (id: unknown, opts: unknown) => listMoments(db, v.id.parse(id), z.object({ offset: z.number().int().min(0), limit: z.number().int().min(1).max(100) }).parse(opts)))
  handle(IPC.facesSummary, (id: unknown) => faceStats(db, v.id.parse(id)))
  handle(IPC.facesForImages, (ids: unknown) => facesForImages(db, z.array(v.id).max(500).parse(ids)))
  handle(IPC.facesPeople, (id: unknown) => listPeople(db, v.id.parse(id)))
  handle(IPC.facesOfPerson, (cid: unknown, n: unknown) => facesOfPerson(db, v.id.parse(cid), z.number().int().min(1).max(60).parse(n)))
  handle(IPC.facesSetLabel, (cid: unknown, label: unknown) => {
    setPersonLabel(db, v.id.parse(cid), z.enum(['bride', 'groom', 'family', 'friend', 'relative']).nullable().parse(label))
    return true as const
  })
  handle(IPC.facesClear, async (id: unknown) => {
    const pid = id == null ? undefined : v.id.parse(id)
    if (proc.active()) throw new Error('Wait for processing to finish or pause it first.')
    const deleted = clearFacialData(db, pid)
    await rm(pid == null ? ctx.refsDir : path.join(ctx.refsDir, String(pid)), { recursive: true, force: true })
    notify('info', 'Facial data cleared', `${deleted.toLocaleString('en-IN')} face record(s) and all face/image embeddings were deleted. Groups are kept; run AI processing again to rebuild face-aware grouping.`)
    return { deleted }
  })

  // Phase 8 export: copies kept originals into the project's destination (already authorised when the project was created).
  const ex = ctx.exporter
  const pairsOpt = z.enum(['both', 'jpg', 'raw'])
  handle(IPC.exportPlan, (id: unknown, pairs: unknown) => ex.plan(v.id.parse(id), pairs == null ? undefined : pairsOpt.parse(pairs)))
  handle(IPC.exportStart, async (id: unknown, resumeId: unknown, options: unknown) => {
    const pid = v.id.parse(id)
    if (proc.active()?.projectId === pid) throw new Error('Wait for processing of this project to finish first.')
    const p = getProject(db, pid)
    if (!p) throw new Error('Project not found')
    await roots.assert(p.destinationPath)
    const opts = options == null ? undefined : z.object({ xmpSidecars: z.boolean(), xmpEmbed: z.boolean(), pairs: pairsOpt.optional() }).strict().parse(options)
    return ex.start(pid, resumeId == null ? undefined : v.id.parse(resumeId), opts)
  })
  handle(IPC.exportPause, () => { ex.pause(); return true as const })
  handle(IPC.exportCancel, () => { ex.cancel(); return true as const })
  handle(IPC.exportActive, () => ex.active())
  handle(IPC.exportList, (id: unknown) => listExports(db, id == null ? undefined : v.id.parse(id)))
  handle(IPC.exportOpen, async (id: unknown, what: unknown) => {
    const r = getExport(db, v.id.parse(id))
    if (!r) throw new Error('Export not found')
    const w = z.enum(['folder', 'html', 'csv']).parse(what)
    const target = w === 'folder' ? r.folder : w === 'html' ? r.reportHtml : r.reportCsv
    if (!target) throw new Error('The report is written when the export finishes.')
    return openPath(target)
  })

  // Phase 6 selection: decisions are computed from groups and scores; only the user's own choices are stored.
  handle(IPC.selSummary, (id: unknown) => selectionSummary(db, v.id.parse(id)))
  handle(IPC.selSet, (img: unknown, d: unknown) => { setOverride(db, v.id.parse(img), z.enum(['keep', 'reject']).nullable().parse(d)); return true as const })
  handle(IPC.selSetMany, (items: unknown) => {
    setOverrides(db, z.array(z.object({ imageId: v.id, decision: z.enum(['keep', 'reject']).nullable() }).strict()).max(5000).parse(items))
    return true as const
  })
  handle(IPC.selSetMode, (id: unknown, mode: unknown) => {
    const pid = v.id.parse(id)
    if (!getProject(db, pid)) throw new Error('Project not found')
    setProjectMode(db, pid, z.enum(['strict', 'balanced', 'conservative', 'manual']).parse(mode))
    return selectionSummary(db, pid)
  })
  handle(IPC.selPhotos, (id: unknown) => listReviewPhotos(db, v.id.parse(id)))
  handle(IPC.selFavourite, (img: unknown, on: unknown) => { setFavourite(db, v.id.parse(img), z.boolean().parse(on)); return true as const })
  handle(IPC.selMark, (img: unknown, mark: unknown) => setMark(db, v.id.parse(img),
    z.object({ rating: z.number().int().min(0).max(5).optional(), color: z.enum(['red', 'yellow', 'green', 'blue', 'purple']).nullable().optional() }).strict().parse(mark)))
  handle(IPC.selReset, (id: unknown) => ({ cleared: clearOverrides(db, v.id.parse(id)) }))
  handle(IPC.selSuggestions, (id: unknown) => listSuggestions(db, v.id.parse(id)))
  handle(IPC.selAnswer, (items: unknown, bulk: unknown) => {
    answerSuggestions(db, z.array(z.object({ imageId: v.id, answer: z.enum(['keep', 'no']).nullable() }).strict()).max(5000).parse(items), z.boolean().optional().parse(bulk))
    return true as const
  })

  // Reference photos: the user shows who the bride, groom and family are. Only paths chosen in Pixvani's own
  // picker are accepted; the photos are only read, and a small face crop is kept for display.
  const pickedRefs = new Set<string>()
  const personLabel = z.enum(['bride', 'groom', 'family', 'friend', 'relative'])
  handle(IPC.refsList, (id: unknown) => listReferences(db, v.id.parse(id)))
  handle(IPC.refsPick, async () => {
    const win = BrowserWindow.getFocusedWindow()
    const opts = { title: 'Choose clear photos of this person', properties: ['openFile' as const, 'multiSelections' as const],
      filters: [{ name: 'Photos', extensions: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif', 'tif', 'tiff', 'cr2', 'cr3', 'nef', 'arw', 'raf', 'dng', 'orf', 'rw2'] }] }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled) return []
    for (const f of res.filePaths) pickedRefs.add(f)
    return res.filePaths
  })
  handle(IPC.refsAdd, async (pid: unknown, label: unknown, paths: unknown) => {
    const projectId = v.id.parse(pid)
    if (!getProject(db, projectId)) throw new Error('Project not found')
    const lab = personLabel.parse(label)
    const files = z.array(z.string()).min(1).max(20).parse(paths)
    if (files.some((f) => !pickedRefs.has(f))) throw new Error('Choose reference photos with the picker.')
    const dir = path.join(ctx.refsDir, String(projectId))
    const failed: { name: string; error: string }[] = []
    let added = 0
    // Family: a group photo is fine — every clear face in it becomes a family reference, except faces that match
    // the bride or groom already added. Bride and groom need a photo where that one person is the largest face.
    const group = lab === 'family'
    let skipped = 0
    for (const [i, f] of files.entries()) {
      const name = `${Date.now()}-${i}.jpg`
      let r: { ok: boolean; embedding?: string; faces_out?: { embedding: string; crop: string }[]; error?: string; models_missing?: boolean }
      try {
        r = await engine.request('reference_face', { path: f, crop_out: path.join(dir, name), all_faces: group }, 60000) as typeof r
      } catch (e) { throw new Error(`AI engine error: ${(e as Error).message}`) }
      if (r.models_missing) throw new Error('The face models are not installed. Install AI models in Settings → AI Engine first.')
      const found = r.ok ? (r.faces_out ?? (r.embedding ? [{ embedding: r.embedding, crop: name }] : [])) : []
      if (!found.length) { failed.push({ name: path.basename(f), error: r.error ?? 'Could not read this photo.' }); continue }
      let fromThis = 0
      let other: PersonLabel | null = null
      for (const face of found) {
        const emb = new Uint8Array(Buffer.from(face.embedding, 'base64'))
        const crop = path.basename(face.crop)
        const conflict = conflictingReference(db, projectId, lab, emb)
        if (conflict) { other = conflict; skipped++; await rm(path.join(dir, crop), { force: true }); continue }
        addReference(db, projectId, lab, path.basename(f), crop, emb)
        fromThis++
      }
      if (!fromThis) {
        failed.push({ name: path.basename(f), error: group
          ? `Every face in this photo looks like the ${other} you already added.`
          : `The main face in this photo looks like the ${other} you already added. Choose a photo where the ${lab} is the largest face.` })
        continue
      }
      pickedRefs.delete(f)
      added += fromThis
    }
    const matched = applyReferenceLabels(db, projectId)
    return { added, failed, matched, skipped }
  })
  handle(IPC.refsRemove, async (id: unknown) => {
    const r = removeReference(db, v.id.parse(id))
    if (!r) throw new Error('Reference photo not found')
    if (r.cropPath) await rm(path.join(ctx.refsDir, String(r.projectId), path.basename(r.cropPath)), { force: true })
    return { matched: applyReferenceLabels(db, r.projectId) }
  })

  const cacheInfo = async () => {
    let bytes = 0
    let count = 0
    const walk = async (d: string) => {
      let entries
      try { entries = await readdir(d, { withFileTypes: true }) } catch { return }
      for (const e of entries) {
        const f = path.join(d, e.name)
        if (e.isDirectory()) await walk(f)
        else if (e.isFile()) { count++; try { bytes += (await fsStat(f)).size } catch { /* raced */ } }
      }
    }
    await walk(ctx.thumbsDir)
    return { thumbnailBytes: bytes, thumbnailCount: count, path: ctx.thumbsDir }
  }
  handle(IPC.cacheInfo, cacheInfo)
  handle(IPC.cacheClearThumbs, async () => {
    if (proc.active()) throw new Error('Wait for processing to finish or pause it first.')
    await rm(ctx.thumbsDir, { recursive: true, force: true })
    clearThumbnails(db)
    notify('info', 'Thumbnail cache cleared', 'Thumbnails will be recreated the next time each project is scanned.')
    return cacheInfo()
  })

  handle(IPC.notificationsList, () => listNotifications(db))
  handle(IPC.notificationsMarkRead, () => { markAllNotificationsRead(db); return true as const })

  return { notify }
}
