export const APP_NAME = 'Pixvani'
export const APP_TAGLINE = 'Your Moments. Your Choice.'

/** Formats Pixvani can discover. Analysis support per format is reported separately. */
export const SUPPORTED_EXTENSIONS = {
  standard: ['.jpg', '.jpeg', '.png', '.webp'],
  extended: ['.heic', '.heif', '.tif', '.tiff', '.bmp'],
  raw: ['.cr2', '.cr3', '.nef', '.arw', '.dng', '.raf', '.orf', '.rw2']
} as const

export const ALL_SUPPORTED_EXTENSIONS: readonly string[] = [
  ...SUPPORTED_EXTENSIONS.standard,
  ...SUPPORTED_EXTENSIONS.extended,
  ...SUPPORTED_EXTENSIONS.raw
]

export const EVENT_TYPES = ['Marriage', 'Reception', 'Engagement', 'Pre-Wedding', 'Haldi', 'Mehendi', 'Birthday', 'Other'] as const

export const SELECTION_MODES = [
  { id: 'strict', label: 'Strict Selection', description: 'One best photo per confidently identified repeated group. Unique photos are kept; uncertain groups are flagged for review.' },
  { id: 'balanced', label: 'Balanced Selection', description: 'Best photo plus up to two genuinely meaningful variations per group.' },
  { id: 'conservative', label: 'Conservative Selection', description: 'Keeps more photos whenever grouping confidence is low. Prioritises avoiding wrong exclusions.' },
  { id: 'manual', label: 'Manual Review', description: 'Analyse, group and rank only. You make every final choice.' }
] as const

/** Phase 5 quality weights (0 = ignore, 1 = normal, up to 3). Scores are relative within a shot group. */
export const QUALITY_PRESETS = {
  balanced: { eyes: 1, faceSharpness: 1, sharpness: 1, exposure: 1, noise: 0.5, pose: 1, expression: 1 },
  portraits: { eyes: 1.6, faceSharpness: 1.3, sharpness: 0.6, exposure: 0.8, noise: 0.3, pose: 1.3, expression: 1.3 },
  // The user's proposed split for posed group photos (eyes 20, face sharpness 20, focus 15, visibility 15 + facing 8,
  // expressions 10, exposure 7; composition 5% is not measured: checked, no reliable signal (AI_MODELS.md); noise not in the proposal), as multipliers of 10%.
  groupPhotos: { eyes: 2, faceSharpness: 2, sharpness: 1.5, exposure: 0.7, noise: 0, pose: 2.3, expression: 1 },
  technical: { eyes: 0.8, faceSharpness: 1, sharpness: 1.4, exposure: 1.3, noise: 1, pose: 0.6, expression: 0.5 }
} as const satisfies Record<string, import('../types').QualityWeights>

export const DEFAULT_SELECTION_PREFERENCES = {
  removeExactDuplicates: true,
  groupSimilar: true,
  groupRepeatedFamily: true,
  preferOpenEyes: true,
  preferSharperFaces: true,
  avoidMotionBlur: true,
  preferUnobstructedFaces: true,
  preferBetterLighting: true,
  preserveCandid: true,
  preserveDifferentPoses: true,
  preserveUnique: true,
  flagUncertain: true
} as const

export const DEFAULT_DESTINATION_FOLDER_NAME = 'Pixvani_Selected'

/** Photos the viewer shows beyond the thumbnail: JPEG/PNG/WebP directly, RAW from its embedded preview and, when zoomed, developed. */
export const BROWSER_IMAGE = /\.(jpe?g|png|webp)$/i
export const RAW_IMAGE = new RegExp(`(${SUPPORTED_EXTENSIONS.raw.map((e) => '\\' + e).join('|')})$`, 'i')
