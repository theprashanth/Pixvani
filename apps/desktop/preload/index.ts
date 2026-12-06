import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type PixvaniApi } from '@shared/contracts/ipc'

const invoke = (ch: string, ...args: unknown[]) => ipcRenderer.invoke(ch, ...args)
const listen = <T>(ch: string, cb: (v: T) => void) => {
  const h = (_e: IpcRendererEvent, v: T) => cb(v)
  ipcRenderer.on(ch, h)
  return () => { ipcRenderer.removeListener(ch, h) }
}

// Narrow, typed bridge. No generic invoke/send is exposed to page scripts.
const api: PixvaniApi = {
  app: { info: () => invoke(IPC.appInfo), openLegal: (which) => invoke(IPC.appOpenLegal, which) },
  preferences: {
    get: () => invoke(IPC.prefsGet),
    set: (patch) => invoke(IPC.prefsSet, patch),
    chooseHeroImage: () => invoke(IPC.prefsChooseHero),
    clearHeroImage: () => invoke(IPC.prefsClearHero)
  },
  dashboard: { stats: () => invoke(IPC.dashboardStats) },
  projects: {
    list: (opts) => invoke(IPC.projectsList, opts),
    get: (id) => invoke(IPC.projectsGet, id),
    create: (input) => invoke(IPC.projectsCreate, input),
    rename: (id, name) => invoke(IPC.projectsRename, id, name),
    setDestination: (id, path) => invoke(IPC.projectsSetDest, id, path),
    setArchived: (id, archived) => invoke(IPC.projectsArchive, id, archived),
    remove: (id) => invoke(IPC.projectsRemove, id),
    openSourceFolder: (id) => invoke(IPC.projectsOpenSource, id),
    openDestinationFolder: (id) => invoke(IPC.projectsOpenDest, id)
  },
  fs: {
    pickFolder: (opts) => invoke(IPC.fsPickFolder, opts),
    scanFolder: (p, r) => invoke(IPC.fsScanFolder, p, r),
    validateDestination: (d, s) => invoke(IPC.fsValidateDest, d, s)
  },
  storage: {
    volumes: () => invoke(IPC.storageVolumes),
    onChanged: (cb) => listen(IPC.storageChanged, cb)
  },
  engine: {
    status: () => invoke(IPC.engineStatus),
    restart: () => invoke(IPC.engineRestart),
    onStatus: (cb) => listen(IPC.engineStatusEvent, cb),
    models: () => invoke(IPC.engineModels),
    installModels: () => invoke(IPC.engineInstallModels),
    onInstallProgress: (cb) => listen(IPC.engineInstallProgress, cb)
  },
  processing: {
    start: (id) => invoke(IPC.procStart, id),
    pause: (id) => invoke(IPC.procPause, id),
    cancel: (id) => invoke(IPC.procCancel, id),
    retryFailed: (id) => invoke(IPC.procRetry, id),
    active: () => invoke(IPC.procActive),
    summary: (id) => invoke(IPC.procSummary, id),
    log: (id) => invoke(IPC.procLog, id),
    images: (id, opts) => invoke(IPC.procImages, id, opts),
    onProgress: (cb) => listen(IPC.procProgressEvent, cb),
    onLog: (cb) => listen(IPC.procLogEvent, cb)
  },
  groups: {
    summary: (id) => invoke(IPC.groupsSummary, id),
    list: (id, opts) => invoke(IPC.groupsList, id, opts),
    get: (g) => invoke(IPC.groupsGet, g),
    setRepresentative: (g, i) => invoke(IPC.groupsSetRep, g, i),
    confirm: (g) => invoke(IPC.groupsConfirm, g),
    dismiss: (g, d) => invoke(IPC.groupsDismiss, g, d),
    removeMember: (g, i) => invoke(IPC.groupsRemoveMember, g, i),
    reset: (g) => invoke(IPC.groupsReset, g),
    regroup: (id) => invoke(IPC.groupsRegroup, id),
    merge: (ids) => invoke(IPC.groupsMerge, ids),
    split: (g, ids) => invoke(IPC.groupsSplit, g, ids)
  },
  moments: { list: (id, opts) => invoke(IPC.momentsList, id, opts) },
  cameras: {
    list: (id) => invoke(IPC.camerasList, id),
    setOffset: (id, key, s) => invoke(IPC.camerasSetOffset, id, key, s)
  },
  faces: {
    summary: (id) => invoke(IPC.facesSummary, id),
    forImages: (ids) => invoke(IPC.facesForImages, ids),
    people: (id) => invoke(IPC.facesPeople, id),
    ofPerson: (c, n) => invoke(IPC.facesOfPerson, c, n),
    setLabel: (c, l) => invoke(IPC.facesSetLabel, c, l),
    clear: (id) => invoke(IPC.facesClear, id)
  },
  selection: {
    summary: (id) => invoke(IPC.selSummary, id),
    set: (img, d) => invoke(IPC.selSet, img, d),
    setMany: (items) => invoke(IPC.selSetMany, items),
    setMode: (id, m) => invoke(IPC.selSetMode, id, m),
    reset: (id) => invoke(IPC.selReset, id),
    photos: (id) => invoke(IPC.selPhotos, id),
    setFavourite: (img, on) => invoke(IPC.selFavourite, img, on),
    setMark: (img, mark) => invoke(IPC.selMark, img, mark),
    suggestions: (id) => invoke(IPC.selSuggestions, id),
    answerSuggestions: (items, bulk) => invoke(IPC.selAnswer, items, bulk)
  },
  exports: {
    plan: (id, pairs) => invoke(IPC.exportPlan, id, pairs),
    start: (id, resumeId, options) => invoke(IPC.exportStart, id, resumeId, options),
    pause: () => invoke(IPC.exportPause),
    cancel: () => invoke(IPC.exportCancel),
    active: () => invoke(IPC.exportActive),
    list: (id) => invoke(IPC.exportList, id),
    open: (id, what) => invoke(IPC.exportOpen, id, what),
    onProgress: (cb) => listen(IPC.exportProgressEvent, cb)
  },
  references: {
    list: (id) => invoke(IPC.refsList, id),
    pick: () => invoke(IPC.refsPick),
    add: (id, label, paths) => invoke(IPC.refsAdd, id, label, paths),
    remove: (id) => invoke(IPC.refsRemove, id)
  },
  cache: {
    info: () => invoke(IPC.cacheInfo),
    clearThumbnails: () => invoke(IPC.cacheClearThumbs)
  },
  notifications: {
    list: () => invoke(IPC.notificationsList),
    markAllRead: () => invoke(IPC.notificationsMarkRead),
    onNew: (cb) => listen(IPC.notificationsNew, cb)
  }
}

contextBridge.exposeInMainWorld('pixvani', api)
