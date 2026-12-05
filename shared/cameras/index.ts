/**
 * Cameras of a project and their clocks. A wedding is often shot on two or three bodies whose clocks differ by minutes;
 * moments and similar-shot grouping go by time, so each camera can be given an offset. Pure; unit-tested.
 */

/** Letters a file name starts with (NLN09657.ARW → NLN). Photographers often give each body its own prefix. */
export const filePrefix = (filename: string) => /^[A-Za-z_]+/.exec(filename)?.[0].toUpperCase() ?? ''

/**
 * Which camera took a photo: make and model (case does not matter: JPEGs say "SONY", RAWs "Sony"), then the body's
 * serial number when the photo has one, else the file name prefix (two bodies of one model, set to NLN… and DSC…).
 */
export function cameraKey(make: string | null, model: string | null, serial: string | null, filename: string): string {
  const m = `${(make ?? '').trim().toLowerCase()}|${(model ?? '').trim().toLowerCase()}`
  return serial ? `${m}|s:${serial.trim()}` : `${m}|p:${filePrefix(filename)}`
}

/** "2026-02-20T09:52:53" (+ optional fraction) shifted by `seconds`, in the same form. Null stays null. */
export function shiftTime(iso: string | null, seconds: number): string | null {
  if (!iso || !seconds) return iso
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(\.\d+)?$/.exec(iso)
  if (!m) return iso
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) + seconds * 1000
  return new Date(t).toISOString().slice(0, 19) + (m[7] ?? '')
}

/** "+0:03:20", "−1:00:00", "0:00:00". */
export function formatOffset(seconds: number): string {
  const s = Math.abs(Math.round(seconds))
  const body = `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
  return seconds > 0 ? `+${body}` : seconds < 0 ? `−${body}` : body
}

/** Parses "+3:20", "-0:03:20", "1:00:00", "−90" (seconds), "+5m", "-2h" into seconds; null when it cannot. */
export function parseOffset(text: string): number | null {
  const t = text.trim().replace(/^−/, '-').replace(/\s+/g, '')
  if (!t) return 0
  const sign = t.startsWith('-') ? -1 : 1
  const body = t.replace(/^[+-]/, '')
  let m: RegExpExecArray | null
  if ((m = /^(\d+)(h|m|s)$/i.exec(body))) return sign * Number(m[1]) * ({ h: 3600, m: 60, s: 1 } as Record<string, number>)[m[2].toLowerCase()]
  if (/^\d+$/.test(body)) return sign * Number(body)
  const parts = body.split(':')
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) return null
  const [h, mi, s] = parts.length === 3 ? parts.map(Number) : [0, ...parts.map(Number)]
  if (mi >= 60 || s >= 60) return null
  return sign * (h * 3600 + mi * 60 + s)
}
