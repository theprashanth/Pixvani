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
  coverImageId: number | null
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

/** One camera of a project (make, model and body) and its clock offset in seconds; first/last are corrected times. */
export interface CameraClock {
  key: string; make: string | null; model: string | null; serial: string | null; prefix: string | null
  photos: number; first: string | null; last: string | null; offsetS: number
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
  /** Models required by the current build's pipeline (Phase 4: face detection, face and image embeddings). */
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
  similaritySensitivity: SimilaritySensitivity
  qualityWeights: QualityWeights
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

/** 'people' (recognising people in already-found faces) is shown as a step but is not a checkpoint: it resumes by itself. */
export type ProcessingStage = 'checking' | 'discovery' | 'metadata' | 'fingerprints' | 'faces' | 'quality' | 'people' | 'grouping' | 'done'

export interface ProcessingProgress {
  projectId: number
  projectName: string
  jobId: number
  stage: ProcessingStage
  state: 'running' | 'pausing' | 'paused' | 'cancelling' | 'cancelled' | 'done' | 'failed' | 'disconnected'
  /** Items processed in the current stage. */
  processed: number
  /** Total for the current stage; null when not yet known (discovery) → show indeterminate progress. */
  total: number | null
  failed: number
  discovered: number
  ratePerSec: number | null
  elapsedMs: number
  /** Only provided once enough items were processed for a stable estimate. */
  etaMs: number | null
  currentFile: string | null
  currentImageId: number | null
  message: string | null
}

export interface ProjectScanSummary {
  fingerprinted: number
  total: number
  totalBytes: number
  pending: number
  done: number
  failed: number
  unsupported: number
  missing: number
  formats: Record<string, number>
  rawJpegPairs: number
  withCaptureTime: number
}

export interface ImageSummary {
  id: number
  filename: string
  relPath: string
  ext: string
  sizeBytes: number
  width: number | null
  height: number | null
  captureTime: string | null
  cameraMake: string | null
  cameraModel: string | null
  metaStatus: 'pending' | 'done' | 'failed' | 'unsupported' | 'missing'
  metaError: string | null
  hasThumb: boolean
}

export interface JobEvent { id: number; projectId: number; level: 'info' | 'success' | 'warning' | 'error'; message: string; createdAt: string }

export interface CacheInfo { thumbnailBytes: number; thumbnailCount: number; path: string }

export type GroupKind = 'exact' | 'identical' | 'similar'
export type SimilaritySensitivity = 'conservative' | 'balanced' | 'aggressive'

export interface DuplicateGroup {
  id: number
  kind: GroupKind
  representativeId: number | null
  /** Grouping confidence 0–1. Independent of photo quality. */
  confidence: number
  confidenceLabel: 'high' | 'medium' | 'low'
  needsReview: boolean
  manual: boolean
  dismissed: boolean
  metrics: { maxPhashDistance?: number; timeSpanSec?: number | null; size?: number; faceAware?: boolean; people?: number; minSceneSim?: number | null; faceUncertain?: boolean; sequence?: boolean }
  members: { imageId: number; filename: string; relPath: string; sizeBytes: number; width: number | null; height: number | null; captureTime: string | null; hasThumb: boolean; phashDistance: number | null; exactOf: number | null; faceCount: number | null; quality?: QualityScore | null; selection?: SelectionDecision | null; rating?: number; color?: ColorLabel | null }[]
}

/** A shot the user would probably keep too (learned from their choices); they confirm or decline it. */
export interface KeepSuggestion {
  imageId: number; filename: string; hasThumb: boolean; groupId: number; size: number
  /** Points behind the group's best shot, and the chance (0–1) the user keeps it. */
  gap: number; chance: number
  bestId: number; bestFilename: string; reason: string
}

/** Phase 6. 'reject' = not selected (nothing is ever deleted). auto = computed from groups and scores; false = the user's own choice. */
export interface SelectionDecision { decision: 'keep' | 'reject' | 'undecided'; reason: string; review: boolean; auto: boolean; groupId: number | null }
/** review: photos worth a check (a RAW + JPEG pair counts once); groupsToCheck: groups in the "To check" queue. */
export interface SelectionSummary { total: number; keep: number; reject: number; undecided: number; review: number; groupsToCheck: number; overrides: number; mode: SelectionMode }

/** Phase 8 exports. */
export type ExportStatus = 'running' | 'paused' | 'done' | 'failed' | 'cancelled'
export interface ExportRecord {
  id: number; projectId: number; folder: string; mode: SelectionMode; status: ExportStatus; total: number; totalBytes: number
  copied: number; skipped: number; failed: number; reportCsv: string | null; reportHtml: string | null; error: string | null; startedAt: string; finishedAt: string | null
  /** Lightroom metadata options this export was started with (kept for a resume). */
  xmpSidecars: boolean; xmpEmbed: boolean
}
/** Photos saved twice by the camera (RAW + JPG of one shot): copy both files, only the JPG, or only the RAW. */
export type RawPairs = 'both' | 'jpg' | 'raw'
/** Lightroom metadata on export. Originals are never changed; only the copies and new .xmp files are written. */
export interface ExportOptions {
  /** RAW + JPG pairs (default both). */
  pairs?: RawPairs
  /** An .xmp sidecar beside each proprietary RAW copy (CR2, NEF, ARW, …). */
  xmpSidecars: boolean
  /** XMP written into the JPEG copies (Lightroom ignores sidecars for JPEG). */
  xmpEmbed: boolean
}
export interface ExportProgress {
  exportId: number; projectId: number; state: ExportStatus | 'pausing' | 'cancelling' | 'disconnected'
  total: number; copied: number; skipped: number; failed: number; bytesDone: number; totalBytes: number
  currentFile: string | null; etaMs: number | null; message: string | null
}
export interface ExportPlan {
  projectId: number; count: number; bytes: number; folder: string; freeBytes: number | null; problems: string[]; warnings: string[]; undecided: number; resumable: ExportRecord | null
  /** Kept shots saved as RAW + JPG (both files kept), before the pairs choice. */
  pairs: number
}

/** Phase 7 review grid: one row per photo, in capture order. */
/** Lightroom's colour labels (keys 6–9 set red, yellow, green, blue). */
export type ColorLabel = 'red' | 'yellow' | 'green' | 'blue' | 'purple'
/** A photographer's own marks on a photo: rating 0 (none) to 5 stars, and a colour label. */
export interface PhotoMark { rating: number; color: ColorLabel | null }

export interface ReviewPhoto {
  imageId: number; filename: string; captureTime: string | null; width: number | null; height: number | null; hasThumb: boolean
  /** The browser can show the original (JPEG/PNG/WebP); RAW and HEIC are previewed from the thumbnail. */
  previewable: boolean
  groupId: number | null; groupKind: GroupKind | null; groupSize: number; score: number | null
  selection: SelectionDecision; favourite: boolean
  rating: number; color: ColorLabel | null
  /** Person clusters seen in the photo (a RAW twin: also those of its JPEG). */
  people: number[]
}

export interface DuplicateSummary {
  exact: { groups: number; photos: number }
  identical: { groups: number; photos: number }
  similar: { groups: number; photos: number }
  needsReview: number
  unique: number
  fingerprinted: number
  fingerprintPending: number
  moments: number
}

export type PersonLabel = 'bride' | 'groom' | 'family' | 'friend' | 'relative'

/** A detected face. Coordinates are normalised (0–1) in the orientation-corrected photo. */
export interface FaceBox { id: number; x: number; y: number; w: number; h: number; confidence: number; sizePx: number; clusterId: number | null; label: PersonLabel | null; state?: FaceState }

/** A reference photo the user supplied for a role; matchedPeople = person clusters currently labelled from it. */
/** A user-supplied photo of a known person (bride, groom, family). cropPath is a file name under the app's refs/<project>/ folder. */
export interface ReferenceFace { id: number; label: PersonLabel; sourceName: string | null; cropPath: string | null; matchedPeople: number }
export interface ReferenceAddResult { added: number; failed: { name: string; error: string }[]; matched: number; /** Faces in a family group photo left out because they match the bride or groom. */ skipped?: number }
/** labelSource: 'user' (set in the People panel, always wins) or 'reference' (matched to a reference photo). */
/** One face of a person, box normalised 0..1 in the oriented photo. */
export interface PersonFace { id: number; imageId: number; fileName: string; x: number; y: number; w: number; h: number }
export interface PersonCluster {
  id: number; label: PersonLabel | null; labelSource: 'user' | 'reference' | null; faceCount: number; photoCount: number
  /** The person's picture: their best clear face (see coverFace). */
  coverImageId: number | null; coverFaceId: number | null; coverFileName: string | null; x: number; y: number; w: number; h: number
  /** Has at least one clear face (front-facing, eyes found, sharp, big enough): only these are listed by default. */
  clear: boolean
}

export interface FaceSummary { analysed: number; pending: number; failed: number; faces: number; people: number }

export interface ModelInfo { id: string; name: string; version: string; license: string; size: number; installed: boolean }

export interface ModelInstallProgress { modelId: string; received: number; total: number; done: boolean; error: string | null }

export interface MomentPhoto { imageId: number; filename: string; captureTime: string | null; hasThumb: boolean; faceCount: number | null; groupId: number | null; isGroupPick: boolean }
/** Consecutive photos of one scene shot without a long pause (e.g. one ritual step). Contains shot groups and single photos. */
export interface Moment { id: number; startTime: string; endTime: string; photoCount: number; groupCount: number; photos: MomentPhoto[] }

/** Phase 5: how much each measured aspect counts when shots of one group are compared. 0 = ignore, 1 = normal. */
export interface QualityWeights { eyes: number; faceSharpness: number; sharpness: number; exposure: number; noise: number; pose: number; expression: number }
export type QualityProfile = 'couple' | 'people' | 'scene'
/** How much of a score rests on real measurements. high: eyes read on ≥ 70% of main faces (scene: global metrics only); medium ≥ 40%; low below. */
export type QualityConfidence = 'high' | 'medium' | 'low'
/** Relative quality of one photo within its shot group (100 = best on every measured aspect). eyesClosed = main people with closed eyes beyond the best shot.
 *  mainFaces / eyesRead: main subjects in this photo and how many of them had readable eyes (coverage). */
/** One measured aspect of a quality score. Points are lost against the group's best shot, so two shots of a group compare term by term. */
export type QualityTerm = 'eyes' | 'turned' | 'covered' | 'smiles' | 'worstFace' | 'faceSharp' | 'sharp' | 'highlights' | 'shadows' | 'noise'
/** Main people in a photo per state, for plain "2 vs 0" comparisons. */
export interface QualityCounts { closed: number; turned: number; covered: number; smiling: number }
export interface QualityScore {
  score: number; rank: number; profile: QualityProfile; reasons: string[]; eyesClosed: number; mainFaces: number; eyesRead: number; confidence: QualityConfidence
  /** Points lost per aspect against the group's best (0 = as good as the best shot). */
  terms: Record<QualityTerm, number>
  counts: QualityCounts
}
/** How a face reads in the quality analysis. main = counts in the score; eyes 'unread' = too small, hidden or turned. */
export interface FaceState { main: boolean; eyes: 'open' | 'half' | 'closed' | 'unread'; turned: boolean; covered: boolean; smile: boolean }
