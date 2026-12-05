/** Lines up the faces of a group's shots into columns, one per person, for the faces grid. Pure; unit-tested. */
import type { DuplicateGroup, FaceBox, PersonLabel } from '../types'

type Member = DuplicateGroup['members'][number]
export interface Column { key: string; label: PersonLabel | null; cx: number; cy: number; n: number }
export interface Row { m: Member; cells: Record<string, FaceBox> }

const LABEL_ORDER: (PersonLabel | null)[] = ['bride', 'groom']
/** Faces of unrecognised people join a column when their centre is this close to the column's average (fraction of the frame). */
const NEAR = 0.07
/** A detection with no eyes found below this confidence is often not a face (flowers, hands, idols; checked by eye on the
 *  real project, 2026-12-05) and has no eyes to check anyway: left out of the faces grid. */
const NO_EYES_MIN_CONF = 0.8
const showInGrid = (f: FaceBox) => (f.state?.main ?? true) && !(f.state?.turned && f.confidence < NO_EYES_MIN_CONF)

/** Lines up the main faces of every shot into columns, one per person: by recognised person first, then by position. */
export function buildFaceColumns(members: Member[], faces: Record<number, FaceBox[]>): { columns: Column[]; rows: Row[] } {
  const cols = new Map<string, Column>()
  let unknown = 0
  const rows: Row[] = members.map((m) => {
    const fs = (faces[m.imageId] ?? []).filter(showInGrid)
    const cells: Record<string, FaceBox> = {}
    for (const f of [...fs].sort((a, b) => (a.clusterId == null ? 1 : 0) - (b.clusterId == null ? 1 : 0))) {
      const fx = f.x + f.w / 2, fy = f.y + f.h / 2
      let key = f.clusterId != null ? `c${f.clusterId}` : null
      if (key && cells[key]) key = null // the same person twice in one shot: place by position instead
      if (!key) {
        let best: Column | null = null, bd = NEAR
        for (const c of cols.values()) {
          const d = Math.hypot(c.cx - fx, c.cy - fy)
          if (d < bd && !cells[c.key]) { bd = d; best = c }
        }
        key = best?.key ?? `u${unknown++}`
      }
      const c = cols.get(key) ?? { key, label: f.label, cx: fx, cy: fy, n: 0 }
      c.cx = (c.cx * c.n + fx) / (c.n + 1); c.cy = (c.cy * c.n + fy) / (c.n + 1); c.n++
      c.label ??= f.label
      cols.set(key, c)
      cells[key] = f
    }
    return { m, cells }
  })
  // People in only one shot of a large group are usually passers-by; keep columns seen in ≥ 25% of shots (at most 40).
  const minN = members.length >= 4 ? Math.ceil(members.length / 4) : 1
  const rank = (l: PersonLabel | null) => { const i = LABEL_ORDER.indexOf(l); return i < 0 ? 9 : i }
  const columns = [...cols.values()].filter((c) => c.n >= minN).sort((a, b) => rank(a.label) - rank(b.label) || a.cx - b.cx).slice(0, 40)
  return { columns, rows }
}
