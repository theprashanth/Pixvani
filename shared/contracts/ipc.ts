import type {
  CacheInfo, DuplicateGroup, DuplicateSummary, GroupKind, ImageSummary, JobEvent, ProcessingProgress, ProjectScanSummary,
  AppInfo, AppNotification, AppPreferences, CreateProjectInput, DashboardStats, DestinationValidation,
  EngineStatus, FolderScanSummary, Project, Result, StorageVolume,
  CameraClock, FaceBox, FaceSummary, Moment, ModelInfo, ModelInstallProgress, PersonCluster, PersonFace, PersonLabel, PhotoMark, ReferenceAddResult, ReferenceFace, ReviewPhoto, ExportOptions, ExportPlan, RawPairs, KeepSuggestion, ExportProgress, ExportRecord, SelectionMode, SelectionSummary
} from '../types'

/**
 * The complete, typed surface the renderer may call. Every handler validates its input
 * in the main process; the renderer never receives raw filesystem or Node access.
 */
export interface PixvaniApi {
  app: {
    info(): Promise<Result<AppInfo>>
    /** Opens the bundled licence review or third-party notices in the default viewer. */
    openLegal(which: 'notices' | 'licences'): Promise<Result<true>>
  }
  preferences: {
    get(): Promise<Result<AppPreferences>>
    set(patch: Partial<AppPreferences>): Promise<Result<AppPreferences>>
    chooseHeroImage(): Promise<Result<AppPreferences | null>>
    clearHeroImage(): Promise<Result<AppPreferences>>
  }
  dashboard: {
    stats(): Promise<Result<DashboardStats>>
  }
  projects: {
    list(opts?: { includeArchived?: boolean }): Promise<Result<Project[]>>
    get(id: number): Promise<Result<Project>>
    create(input: CreateProjectInput): Promise<Result<Project>>
    rename(id: number, name: string): Promise<Result<Project>>
    /** Changes where exports go (checked like at creation: exists, writable, not inside a source). Earlier exports stay where they are. */
    setDestination(id: number, path: string): Promise<Result<Project>>
    setArchived(id: number, archived: boolean): Promise<Result<Project>>
    /** Removes Pixvani records only. Never touches source photographs. */
    remove(id: number): Promise<Result<true>>
    openSourceFolder(id: number): Promise<Result<true>>
    openDestinationFolder(id: number): Promise<Result<true>>
  }
  fs: {
    pickFolder(opts: { title: string; createDirectory?: boolean; defaultPath?: string }): Promise<Result<string | null>>
    scanFolder(path: string, recursive: boolean): Promise<Result<FolderScanSummary>>
    validateDestination(dest: string, sources: string[]): Promise<Result<DestinationValidation>>
  }
  storage: {
    volumes(): Promise<Result<StorageVolume[]>>
    onChanged(cb: (volumes: StorageVolume[]) => void): () => void
  }
  engine: {
    status(): Promise<Result<EngineStatus>>
    restart(): Promise<Result<EngineStatus>>
    onStatus(cb: (status: EngineStatus) => void): () => void
    /** Models the pipeline needs, with verified install state. */
    models(): Promise<Result<ModelInfo[]>>
    /** Downloads missing models (internet needed once), verifies SHA-256, then restarts the engine. */
    installModels(): Promise<Result<ModelInfo[]>>
    onInstallProgress(cb: (p: ModelInstallProgress) => void): () => void
  }
  processing: {
    /** Starts a scan, or resumes a paused/interrupted one. */
    start(projectId: number): Promise<Result<true>>
    pause(projectId: number): Promise<Result<true>>
    cancel(projectId: number): Promise<Result<true>>
    retryFailed(projectId: number): Promise<Result<true>>
    active(): Promise<Result<ProcessingProgress | null>>
    summary(projectId: number): Promise<Result<ProjectScanSummary>>
    log(projectId: number): Promise<Result<JobEvent[]>>
    images(projectId: number, opts: { offset: number; limit: number; status?: ImageSummary['metaStatus'] | 'problem' }): Promise<Result<ImageSummary[]>>
    onProgress(cb: (p: ProcessingProgress) => void): () => void
    onLog(cb: (e: JobEvent) => void): () => void
  }
  groups: {
    summary(projectId: number): Promise<Result<DuplicateSummary>>
    list(projectId: number, opts: { kind?: GroupKind | 'review'; offset: number; limit: number }): Promise<Result<DuplicateGroup[]>>
    /** One group as it is now (after a Keep / Leave out). null when it no longer exists. */
    get(groupId: number): Promise<Result<DuplicateGroup | null>>
    /** User picks the photo to keep. Locks the group against re-analysis. */
    setRepresentative(groupId: number, imageId: number): Promise<Result<DuplicateGroup>>
    confirm(groupId: number): Promise<Result<DuplicateGroup>>
    /** "Not duplicates": all photos are treated as unique. Reversible. */
    dismiss(groupId: number, dismissed: boolean): Promise<Result<DuplicateGroup>>
    removeMember(groupId: number, imageId: number): Promise<Result<DuplicateGroup>>
    /** Discards the user's edits for this group so the next analysis may regroup it. */
    reset(groupId: number): Promise<Result<true>>
    /** Re-runs grouping with current sensitivity; user-edited groups are preserved. */
    regroup(projectId: number): Promise<Result<DuplicateSummary>>
    /** Merges groups into the first one (locked as a user edit). */
    merge(groupIds: number[]): Promise<Result<DuplicateGroup>>
    /** Moves the given photos into a new group of their own (both groups locked). */
    split(groupId: number, imageIds: number[]): Promise<Result<DuplicateGroup>>
  }
  moments: {
    list(projectId: number, opts: { offset: number; limit: number }): Promise<Result<Moment[]>>
  }
  cameras: {
    list(projectId: number): Promise<Result<CameraClock[]>>
    /** Sets a camera's clock offset (seconds) and regroups the project with the corrected times. */
    setOffset(projectId: number, key: string, offsetS: number): Promise<Result<CameraClock[]>>
  }
  faces: {
    summary(projectId: number): Promise<Result<FaceSummary>>
    forImages(imageIds: number[]): Promise<Result<Record<number, FaceBox[]>>>
    people(projectId: number): Promise<Result<PersonCluster[]>>
    /** The clearest faces of one person (largest first), to see who they are. */
    ofPerson(clusterId: number, limit: number): Promise<Result<PersonFace[]>>
    setLabel(clusterId: number, label: PersonLabel | null): Promise<Result<true>>
    /** Deletes face boxes, embeddings and person clusters. All projects when projectId is omitted. */
    clear(projectId?: number): Promise<Result<{ deleted: number }>>
  }
  selection: {
    summary(projectId: number): Promise<Result<SelectionSummary>>
    /** The user's choice for one photo; null returns it to the automatic decision. */
    set(imageId: number, decision: 'keep' | 'reject' | null): Promise<Result<true>>
    /** Several choices in one step (all or nothing). */
    setMany(items: { imageId: number; decision: 'keep' | 'reject' | null }[]): Promise<Result<true>>
    setMode(projectId: number, mode: SelectionMode): Promise<Result<SelectionSummary>>
    /** Removes all of the user's choices in a project. */
    reset(projectId: number): Promise<Result<{ cleared: number }>>
    /** Phase 7 review grid: every photo with its decision. */
    photos(projectId: number): Promise<Result<ReviewPhoto[]>>
    setFavourite(imageId: number, on: boolean): Promise<Result<true>>
    /** Star rating (0–5) and/or colour label; a field left out is kept. */
    setMark(imageId: number, mark: Partial<PhotoMark>): Promise<Result<PhotoMark>>
    /** Shots the user would probably keep too (learned from their choices), most likely first; examples = choices learned from. */
    suggestions(projectId: number): Promise<Result<{ items: KeepSuggestion[]; examples: number }>>
    /** keep / no answers a suggestion (as the user's keep / leave-out choice); null takes it back. bulk ("Keep all"): not learned from. */
    answerSuggestions(items: { imageId: number; answer: 'keep' | 'no' | null }[], bulk?: boolean): Promise<Result<true>>
  }
  exports: {
    /** What an export would copy now, where, and any problems (space, permissions). */
    plan(projectId: number, pairs?: RawPairs): Promise<Result<ExportPlan>>
    /** Starts a new export, or resumes the given unfinished one (which keeps its own metadata options). */
    start(projectId: number, resumeId?: number, options?: ExportOptions): Promise<Result<ExportRecord>>
    pause(): Promise<Result<true>>
    cancel(): Promise<Result<true>>
    active(): Promise<Result<ExportProgress | null>>
    list(projectId?: number): Promise<Result<ExportRecord[]>>
    open(exportId: number, what: 'folder' | 'html' | 'csv'): Promise<Result<true>>
    onProgress(cb: (p: ExportProgress) => void): () => void
  }
  references: {
    list(projectId: number): Promise<Result<ReferenceFace[]>>
    /** Native picker; the chosen paths are the only ones `add` accepts. */
    pick(): Promise<Result<string[]>>
    add(projectId: number, label: PersonLabel, paths: string[]): Promise<Result<ReferenceAddResult>>
    remove(id: number): Promise<Result<{ matched: number }>>
  }
  cache: {
    info(): Promise<Result<CacheInfo>>
    clearThumbnails(): Promise<Result<CacheInfo>>
  }
  notifications: {
    list(): Promise<Result<AppNotification[]>>
    markAllRead(): Promise<Result<true>>
    onNew(cb: (n: AppNotification) => void): () => void
  }
}

export const IPC = {
  appInfo: 'app:info',
  appOpenLegal: 'app:openLegal',
  prefsGet: 'prefs:get',
  prefsSet: 'prefs:set',
  prefsChooseHero: 'prefs:chooseHero',
  prefsClearHero: 'prefs:clearHero',
  dashboardStats: 'dashboard:stats',
  projectsList: 'projects:list',
  projectsGet: 'projects:get',
  projectsCreate: 'projects:create',
  projectsRename: 'projects:rename',
  projectsSetDest: 'projects:setDestination',
  projectsArchive: 'projects:archive',
  projectsRemove: 'projects:remove',
  projectsOpenSource: 'projects:openSource',
  projectsOpenDest: 'projects:openDest',
  fsPickFolder: 'fs:pickFolder',
  fsScanFolder: 'fs:scanFolder',
  fsValidateDest: 'fs:validateDest',
  storageVolumes: 'storage:volumes',
  storageChanged: 'storage:changed',
  engineStatus: 'engine:status',
  engineRestart: 'engine:restart',
  engineStatusEvent: 'engine:statusEvent',
  procStart: 'proc:start',
  procPause: 'proc:pause',
  procCancel: 'proc:cancel',
  procRetry: 'proc:retry',
  procActive: 'proc:active',
  procSummary: 'proc:summary',
  procLog: 'proc:log',
  procImages: 'proc:images',
  procProgressEvent: 'proc:progress',
  procLogEvent: 'proc:logEvent',
  groupsSummary: 'groups:summary',
  groupsList: 'groups:list',
  groupsGet: 'groups:get',
  groupsSetRep: 'groups:setRep',
  groupsConfirm: 'groups:confirm',
  groupsDismiss: 'groups:dismiss',
  groupsRemoveMember: 'groups:removeMember',
  groupsReset: 'groups:reset',
  groupsRegroup: 'groups:regroup',
  groupsMerge: 'groups:merge',
  groupsSplit: 'groups:split',
  momentsList: 'moments:list',
  facesSummary: 'faces:summary',
  facesForImages: 'faces:forImages',
  facesPeople: 'faces:people',
  camerasList: 'cameras:list',
  camerasSetOffset: 'cameras:setOffset',
  facesOfPerson: 'faces:ofPerson',
  facesSetLabel: 'faces:setLabel',
  facesClear: 'faces:clear',
  selSummary: 'selection:summary',
  selSet: 'selection:set',
  selSetMany: 'selection:setMany',
  selSetMode: 'selection:setMode',
  selReset: 'selection:reset',
  selPhotos: 'selection:photos',
  selFavourite: 'selection:favourite',
  selMark: 'selection:mark',
  selSuggestions: 'selection:suggestions',
  selAnswer: 'selection:answerSuggestions',
  exportPlan: 'export:plan',
  exportStart: 'export:start',
  exportPause: 'export:pause',
  exportCancel: 'export:cancel',
  exportActive: 'export:active',
  exportList: 'export:list',
  exportOpen: 'export:open',
  exportProgressEvent: 'export:progressEvent',
  refsList: 'refs:list',
  refsPick: 'refs:pick',
  refsAdd: 'refs:add',
  refsRemove: 'refs:remove',
  engineModels: 'engine:models',
  engineInstallModels: 'engine:installModels',
  engineInstallProgress: 'engine:installProgress',
  cacheInfo: 'cache:info',
  cacheClearThumbs: 'cache:clearThumbs',
  notificationsList: 'notifications:list',
  notificationsMarkRead: 'notifications:markRead',
  notificationsNew: 'notifications:new'
} as const
