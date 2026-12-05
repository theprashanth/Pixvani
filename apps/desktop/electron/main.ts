import { app, BrowserWindow, nativeTheme, net, protocol, session, shell, type IpcMainInvokeEvent } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { readdir, rm, stat } from 'node:fs/promises'
import { rawPreview } from './services/rawPreview'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { IPC } from '@shared/contracts/ipc'
import { openDatabase, type Db } from '../../../database/connection'
import { addNotification } from '../../../database/repositories/notifications'
import { ModelManager } from './services/models'
import { EngineManager } from './services/engine'
import { AuthorizedRoots, isWithin } from './services/paths'
import { listVolumes, watchVolumes } from './services/storage'
import { ProcessingManager } from './services/processing'
import { ExportManager } from './services/export'
import { recoverInterruptedExports } from '../../../database/repositories/exports'
import type { ExportProgress } from '@shared/types'
import { recoverInterruptedJobs } from '../../../database/repositories/jobs'
import { getProject } from '../../../database/repositories/projects'
import { broadcast, registerHandlers } from './ipc/handlers'

const MEDIA_SCHEME = 'pixvani-media'
/** Developed RAW previews kept on disk (~4 MB each). */
const RAW_CACHE_N = 150

async function pruneRawCache(dir: string) {
  const files: { f: string; t: number }[] = []
  for (const p of await readdir(dir).catch(() => [] as string[])) {
    for (const f of await readdir(path.join(dir, p)).catch(() => [] as string[])) {
      const full = path.join(dir, p, f)
      const s = await stat(full).catch(() => null)
      if (s) files.push({ f: full, t: s.mtimeMs })
    }
  }
  files.sort((a, b) => b.t - a.t)
  for (const x of files.slice(RAW_CACHE_N)) await rm(x.f, { force: true })
}
protocol.registerSchemesAsPrivileged([{ scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }])

const DEV_URL = process.env.ELECTRON_RENDERER_URL
// PIXVANI_APP_ROOT lets the UI capture script (scripts/capture-ui.mjs) run the built app from outside the project root.
const appRoot = process.env.PIXVANI_APP_ROOT ?? app.getAppPath()
/** The engine (Python package, worker, model registry, runtime) lives outside app.asar in a packaged app. */
const engineRoot = app.isPackaged && !process.env.PIXVANI_APP_ROOT ? process.resourcesPath : appRoot

let db: Db | null = null
let engine: EngineManager | null = null
let stopWatching: (() => void) | null = null

function isTrustedUrl(url: string): boolean {
  if (DEV_URL && url.startsWith(DEV_URL)) return true
  try {
    const u = new URL(url)
    return u.protocol === 'file:' && isWithin(decodeURIComponent(u.pathname), path.join(appRoot, 'out', 'renderer'))
  } catch {
    return false
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: 'Pixvani',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 18, y: 18 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111019' : '#F5F4FA',
    webPreferences: {
      preload: path.join(path.dirname(fileURLToPath(import.meta.url)), '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  })
  win.once('ready-to-show', () => win.show())
  // No in-app navigation away from the renderer, no new windows. External http(s) links open in the browser.
  win.webContents.on('will-navigate', (e, url) => { if (!isTrustedUrl(url)) e.preventDefault() })
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  if (DEV_URL) void win.loadURL(DEV_URL)
  else void win.loadFile(path.join(appRoot, 'out', 'renderer', 'index.html'))
  return win
}

// One window, one database: a second launch focuses the running app instead of opening the database twice.
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()
app.on('second-instance', () => {
  const w = BrowserWindow.getAllWindows()[0]
  if (w) { if (w.isMinimized()) w.restore(); w.focus() }
})

app.whenReady().then(async () => {
  if (!gotLock) return
  const userData = app.getPath('userData')
  mkdirSync(userData, { recursive: true })
  const mediaDir = path.join(userData, 'media')
  const dbPath = path.join(userData, 'pixvani.db')
  db = openDatabase(dbPath)

  const thumbsDir = path.join(userData, 'thumbs')
  const refsDir = path.join(userData, 'refs')
  const rawDir = path.join(userData, 'raw-previews')
  // RAW files developed for zooming: cached by image (a few MB each), the oldest removed past RAW_CACHE_N; one engine
  // request per image at a time.
  const developing = new Map<number, Promise<string | null>>()
  const developRaw = (r: { id: number; pid: number; p: string }): Promise<string | null> => {
    const out = path.join(rawDir, String(r.pid), `${r.id}.jpg`)
    if (existsSync(out)) return Promise.resolve(out)
    const running = developing.get(r.id)
    if (running) return running
    const job = (async () => {
      try {
        if (!engine) return null
        const res = await engine.request('render_raw', { path: r.p, out }, 60000) as { ok: boolean }
        if (!res.ok) return null
        void pruneRawCache(rawDir)
        return out
      } catch { return null } finally { developing.delete(r.id) }
    })()
    developing.set(r.id, job)
    return job
  }
  // Serves only Pixvani's own cache files: pixvani-media://local/<file> (media) and pixvani-media://thumb/<project>/<image>.jpg pixvani-media://ref/<project>/<crop>.jpg, and pixvani-media://orig/<imageId> (a project photo's original, read-only, JPEG/PNG/WebP).
  protocol.handle(MEDIA_SCHEME, (req) => {
    const u = new URL(req.url)
    const parts = decodeURIComponent(u.pathname).split('/').filter(Boolean)
    let file: string | null = null, root = ''
    if (u.host === 'local' && parts.length === 1) { root = mediaDir; file = path.join(mediaDir, path.basename(parts[0])) }
    if (u.host === 'thumb' && parts.length === 2 && /^\d+$/.test(parts[0]) && /^\d+\.jpg$/.test(parts[1])) { root = thumbsDir; file = path.join(thumbsDir, parts[0], parts[1]) }
    // Review preview: the original of a photo known to the database, only types the browser can show. Read-only.
    // RAW files: orig is the RAW developed at full resolution (engine, cached); preview is the camera's own JPEG inside it.
    if ((u.host === 'orig' || u.host === 'preview') && parts.length === 1 && /^\d+$/.test(parts[0])) {
      const r = db!.prepare('SELECT id, project_id pid, abs_path p, is_raw raw, orientation o FROM images WHERE id = ?').get(Number(parts[0])) as { id: number; pid: number; p: string; raw: number; o: number | null } | undefined
      if (!r) return new Response('Not found', { status: 404 })
      if (!r.raw) {
        if (!/\.(jpe?g|png|webp)$/i.test(r.p)) return new Response('Not found', { status: 404 })
        return net.fetch(pathToFileURL(r.p).toString())
      }
      const jpeg = { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' } }
      if (u.host === 'preview') {
        return rawPreview(r.p, r.o).then((b) => (b ? new Response(new Uint8Array(b), jpeg) : new Response('No preview', { status: 404 })), () => new Response('Not found', { status: 404 }))
      }
      return developRaw(r).then((f) => (f ? net.fetch(pathToFileURL(f).toString()) : new Response('Could not develop', { status: 404 })))
    }
    if (u.host === 'ref' && parts.length === 2 && /^\d+$/.test(parts[0]) && /^[\d-]+\.jpg$/.test(parts[1])) { root = refsDir; file = path.join(refsDir, parts[0], parts[1]) }
    if (!file || !root || !isWithin(file, root)) return new Response('Forbidden', { status: 403 })
    return net.fetch(pathToFileURL(file).toString())
  })

  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    const csp = DEV_URL
      ? "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: pixvani-media:; connect-src 'self' ws: http://localhost:*; font-src 'self' data:"
      : "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: pixvani-media:; font-src 'self' data:"
    cb({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] } })
  })

  const modelsDir = path.join(userData, 'models')
  engine = new EngineManager(engineRoot, modelsDir)
  const models = new ModelManager(engineRoot, modelsDir, db)
  engine.on('status', (s) => broadcast(IPC.engineStatusEvent, s))

  for (const pid of recoverInterruptedJobs(db)) {
    const p = getProject(db, pid)
    if (p) addNotification(db, 'warning', `Processing of “${p.name}” was interrupted`, 'Progress was saved. Open AI Processing to resume.')
  }
  const processing = new ProcessingManager(db, engine, thumbsDir)
  const interruptedExports = recoverInterruptedExports(db)
  if (interruptedExports) addNotification(db, 'warning', 'An export was interrupted', 'Progress was saved. Open Exports & Reports to resume.')
  const exporter = new ExportManager(db)
  exporter.on('progress', (p) => broadcast(IPC.exportProgressEvent, p))
  processing.on('progress', (p) => broadcast(IPC.procProgressEvent, p))
  processing.on('log', (e) => broadcast(IPC.procLogEvent, e))

  const roots = new AuthorizedRoots()
  const isTrustedSender = (e: IpcMainInvokeEvent) => !!e.senderFrame && isTrustedUrl(e.senderFrame.url)
  const { notify } = registerHandlers({ db, engine, processing, thumbsDir, roots, mediaDir, refsDir, isTrustedSender, dbPath, models, exporter })

  exporter.on('finished', (p?: ExportProgress) => {
    if (!p) return
    const name = getProject(db!, p.projectId)?.name ?? 'project'
    if (p.state === 'done') notify(p.failed ? 'warning' : 'success', `Export finished: ${name}`, `${p.copied.toLocaleString('en-IN')} photo(s) copied and verified${p.skipped ? `, ${p.skipped} already there` : ''}${p.failed ? `, ${p.failed} could not be copied` : ''}. Reports are in the export folder.`)
    else if (p.state === 'disconnected' || p.state === 'failed') notify('error', `Export stopped: ${name}`, p.message ?? 'Progress was saved; resume from Exports & Reports.')
  })
  processing.on('finished', (pid: number, outcome: string) => {
    const p = getProject(db!, pid)
    if (!p) return
    if (outcome === 'done') notify('success', `Scan finished: ${p.name}`, `${p.totalPhotos.toLocaleString('en-IN')} photos ready for analysis.`)
    if (outcome === 'disconnected') notify('error', `Source drive disconnected: ${p.name}`, 'Progress was saved. Reconnect the drive and resume.')
    if (outcome === 'failed') notify('error', `Processing stopped: ${p.name}`, 'See the activity log in AI Processing.')
  })

  let lastEngineState = ''
  engine.on('status', (s) => {
    if (s.state === lastEngineState) return
    if (s.state === 'error' || s.state === 'offline') notify('warning', 'AI engine unavailable', s.message)
    lastEngineState = s.state
  })

  let knownVolumes = new Set((await listVolumes()).map((v) => v.mountPath))
  stopWatching = watchVolumes(async () => {
    const vols = await listVolumes()
    const now = new Set(vols.map((v) => v.mountPath))
    for (const v of vols) if (!knownVolumes.has(v.mountPath)) notify('info', `Storage connected: ${v.name}`, v.mountPath)
    for (const m of knownVolumes) if (!now.has(m)) notify('warning', 'Storage disconnected', m)
    await processing.checkConnection()
    knownVolumes = now
    broadcast(IPC.storageChanged, vols)
  })

  createWindow()
  void engine.start()

  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
})

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })

app.on('before-quit', () => {
  // Any running job stays marked 'running' and is recovered as 'paused' on next launch (batches are committed).
  stopWatching?.()
  // Detach listeners first: the engine exits after the database is closed, and its "stopped" status must not try to
  // write a notification into the closed database (that threw "database is not open" on every quit).
  engine?.removeAllListeners('status')
  void engine?.stop()
  try { db?.close() } catch { /* already closed */ }
})
