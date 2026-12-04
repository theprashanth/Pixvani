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

export const DEFAULT_QUALITY_WEIGHTS = {
  eyeOpenness: 20,
  faceSharpness: 20,
  focusMotionBlur: 15,
  faceVisibility: 15,
  expression: 10,
  cameraFacing: 8,
  exposure: 7,
  composition: 5
} as const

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
