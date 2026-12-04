import type { EVENT_TYPES, SELECTION_MODES, DEFAULT_SELECTION_PREFERENCES } from '../constants'

export type EventType = (typeof EVENT_TYPES)[number]
export type SelectionMode = (typeof SELECTION_MODES)[number]['id']
export type SelectionPreferences = { [K in keyof typeof DEFAULT_SELECTION_PREFERENCES]: boolean }
export type ThemePreference = 'light' | 'dark' | 'system'

export type ProjectStatus =
  | 'not_started'
  | 'scanning'
  | 'analyzing'
  | 'paused'
  | 'in_review'
  | 'ready_to_export'
  | 'completed'
  | 'failed'
  | 'source_disconnected'

export interface ProjectSource {
  id: number
  path: string
  recursive: boolean
  volumePath: string | null
  photoCount: number | null
  totalBytes: number | null
}

export interface Project {
  id: number
  name: string
  eventType: EventType
  eventDate: string | null
  notes: string | null
  destinationPath: string
  selectionMode: SelectionMode
  preferences: SelectionPreferences
  status: ProjectStatus
  archived: boolean
  createdAt: string
  updatedAt: string
  sources: ProjectSource[]
  totalPhotos: number
  selectedPhotos: number
  coverImagePath: string | null
}

export interface CreateProjectInput {
  name: string
  eventType: EventType
  eventDate: string | null
  notes: string | null
  sources: { path: string; recursive: boolean }[]
  destinationPath: string
  selectionMode: SelectionMode
  preferences: SelectionPreferences
}

export interface DashboardStats {
  totalProjects: number
  photosAnalyzed: number
  photosSelected: number
  /** Percentage of analysed eligible photos filtered out in projects with finalized selections; null when no finalized data exists. */
  photosFilteredPct: number | null
  /** Bytes not included in the selected export (source size − selected size). Not physically freed disk space. */
  exportSpaceSavedBytes: number
  incompleteProjects: number
}

export interface StorageVolume {
  name: string
  mountPath: string
  totalBytes: number
  freeBytes: number
  isInternal: boolean
  isRemovable: boolean | null
  isReadOnly: boolean
  connected: boolean
}

export interface FolderScanSummary {
  path: string
  photoCount: number
  totalBytes: number
  formats: Record<string, number>
  unsupportedCount: number
  skippedDirectories: number
  errors: string[]
  truncated: boolean
}

export interface DestinationValidation {
  path: string
  exists: boolean
  writable: boolean
  freeBytes: number | null
  insideSource: boolean
  containsSource: boolean
  existingEntries: number
  problems: string[]
  warnings: string[]
}

export type EngineState = 'initializing' | 'ready' | 'processing' | 'paused' | 'offline' | 'error'

export interface EngineStatus {
  state: EngineState
  message: string
  engineVersion: string | null
  pythonVersion: string | null
  capabilities: Record<string, boolean>
  /** Models required by the current build's pipeline; empty until model-backed stages are implemented. */
  requiredModels: { id: string; installed: boolean }[]
  lastCheckedAt: string
}

export interface AppNotification {
  id: number
  level: 'info' | 'success' | 'warning' | 'error'
  title: string
  body: string | null
  read: boolean
  createdAt: string
}

export interface AppPreferences {
  theme: ThemePreference
  showHero: boolean
  heroImagePath: string | null
  studioName: string
  defaultSelectionMode: SelectionMode
  defaultSourceFolder: string | null
  defaultDestinationFolder: string | null
  sidebarCollapsed: boolean
}

export interface AppInfo {
  version: string
  electron: string
  node: string
  sqlite: string
  platform: string
  arch: string
  userDataPath: string
  databasePath: string
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: string }
