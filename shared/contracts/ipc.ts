import type {
  AppInfo, AppNotification, AppPreferences, CreateProjectInput, DashboardStats, DestinationValidation,
  EngineStatus, FolderScanSummary, Project, Result, StorageVolume
} from '../types'

/**
 * The complete, typed surface the renderer may call. Every handler validates its input
 * in the main process; the renderer never receives raw filesystem or Node access.
 */
export interface PixvaniApi {
  app: {
    info(): Promise<Result<AppInfo>>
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
  }
  notifications: {
    list(): Promise<Result<AppNotification[]>>
    markAllRead(): Promise<Result<true>>
    onNew(cb: (n: AppNotification) => void): () => void
  }
}

export const IPC = {
  appInfo: 'app:info',
  prefsGet: 'prefs:get',
  prefsSet: 'prefs:set',
  prefsChooseHero: 'prefs:chooseHero',
  prefsClearHero: 'prefs:clearHero',
  dashboardStats: 'dashboard:stats',
  projectsList: 'projects:list',
  projectsGet: 'projects:get',
  projectsCreate: 'projects:create',
  projectsRename: 'projects:rename',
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
  notificationsList: 'notifications:list',
  notificationsMarkRead: 'notifications:markRead',
  notificationsNew: 'notifications:new'
} as const
