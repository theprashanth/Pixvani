import type { ColorLabel, PhotoMark } from '../types'

/** Colour label keys, as in Lightroom: 6 red, 7 yellow, 8 green, 9 blue (purple has no key). */
export const COLOR_KEYS: Record<string, ColorLabel> = { 6: 'red', 7: 'yellow', 8: 'green', 9: 'blue' }

/**
 * The mark a key sets, given the current one, or null when the key is not a marking key.
 * 1–5: that many stars · 0: no stars · 6–9: that colour label (pressing it again removes it). Same as Lightroom.
 */
export function markForKey(key: string, cur: PhotoMark): Partial<PhotoMark> | null {
  if (/^[0-5]$/.test(key)) return { rating: Number(key) }
  const c = COLOR_KEYS[key]
  if (c) return { color: cur.color === c ? null : c }
  return null
}
