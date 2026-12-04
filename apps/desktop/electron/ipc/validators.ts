import { z } from 'zod'
import { EVENT_TYPES, DEFAULT_SELECTION_PREFERENCES } from '@shared/constants'

export const id = z.number().int().positive()
export const absPath = z.string().min(1).max(4096).refine((p) => !p.includes('\0'), 'invalid path')
const selectionMode = z.enum(['strict', 'balanced', 'conservative', 'manual'])

const prefsShape = Object.fromEntries(Object.keys(DEFAULT_SELECTION_PREFERENCES).map((k) => [k, z.boolean()])) as Record<keyof typeof DEFAULT_SELECTION_PREFERENCES, z.ZodBoolean>

export const createProjectInput = z.object({
  name: z.string().trim().min(1, 'Project name is required').max(120),
  eventType: z.enum(EVENT_TYPES),
  eventDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  notes: z.string().max(4000).nullable(),
  sources: z.array(z.object({ path: absPath, recursive: z.boolean() })).min(1, 'Select at least one source folder').max(20),
  destinationPath: absPath,
  selectionMode,
  preferences: z.object(prefsShape)
})

export const preferencesPatch = z.object({
  theme: z.enum(['light', 'dark', 'system']),
  showHero: z.boolean(),
  studioName: z.string().trim().min(1).max(60),
  defaultSelectionMode: selectionMode,
  defaultSourceFolder: absPath.nullable(),
  defaultDestinationFolder: absPath.nullable(),
  sidebarCollapsed: z.boolean(),
  similaritySensitivity: z.enum(['conservative', 'balanced', 'aggressive']),
  qualityWeights: z.object({ eyes: z.number().min(0).max(3), faceSharpness: z.number().min(0).max(3), sharpness: z.number().min(0).max(3), exposure: z.number().min(0).max(3), noise: z.number().min(0).max(3), pose: z.number().min(0).max(3), expression: z.number().min(0).max(3) })
}).partial().strict()

export const pickFolderOpts = z.object({ title: z.string().max(200), createDirectory: z.boolean().optional(), defaultPath: absPath.optional() })
