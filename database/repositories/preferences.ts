import { QUALITY_PRESETS } from '../../shared/constants'
import type { AppPreferences } from '../../shared/types'
import type { Db } from '../connection'

export const DEFAULT_PREFERENCES: AppPreferences = {
  theme: 'system',
  showHero: true,
  heroImagePath: null,
  studioName: 'My Studio',
  defaultSelectionMode: 'strict',
  defaultSourceFolder: null,
  defaultDestinationFolder: null,
  sidebarCollapsed: false,
  similaritySensitivity: 'balanced',
  qualityWeights: { ...QUALITY_PRESETS.balanced }
}

export function getPreferences(db: Db): AppPreferences {
  const rows = db.prepare('SELECT key, value FROM preferences').all() as { key: string; value: string }[]
  const out: Record<string, unknown> = { ...DEFAULT_PREFERENCES }
  for (const r of rows) {
    if (!(r.key in DEFAULT_PREFERENCES)) continue
    try { out[r.key] = JSON.parse(r.value) } catch { /* ignore corrupt value, keep default */ }
  }
  // Weights saved before an aspect existed (e.g. pose, expression) get its default instead of undefined.
  out.qualityWeights = { ...DEFAULT_PREFERENCES.qualityWeights, ...(out.qualityWeights as object) }
  return out as unknown as AppPreferences
}

export function setPreferences(db: Db, patch: Partial<AppPreferences>): AppPreferences {
  const stmt = db.prepare('INSERT INTO preferences (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULT_PREFERENCES) || v === undefined) continue
    stmt.run(k, JSON.stringify(v))
  }
  return getPreferences(db)
}
