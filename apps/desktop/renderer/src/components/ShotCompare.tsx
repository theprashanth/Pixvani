import { Check, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { compareShots } from '@shared/compare'
import type { DuplicateGroup, FaceBox, PersonLabel } from '@shared/types'
import { cx } from '../lib/format'
import { thumbUrl } from '../lib/progress'
import { origUrl } from './ReviewGrid'

type Member = DuplicateGroup['members'][number]
const PREVIEWABLE = /\.(jpe?g|png|webp)$/i

/** What separates two shots of a group, aspect by aspect, with the winning side ticked. */
export function ShotDiffPanel({ left, right, leftLabel, rightLabel }: { left: Member; right: Member; leftLabel: string; rightLabel: string }) {
  if (!left.quality || !right.quality) {
    return <p className="text-center text-[12px] text-white/60 py-2">No quality measurements for {!left.quality ? left.filename : right.filename}: nothing to compare.</p>
  }
  const diffs = compareShots(left.quality, right.quality)
  const lq = left.quality.score, rq = right.quality.score
  const verdict = lq === rq ? 'Both shots score the same' : `${lq > rq ? leftLabel : rightLabel} is better by ${Math.abs(lq - rq)} points`
  return (
    <div className="mx-4 mt-2 rounded-xl bg-white/[.06] text-white/90 text-[12px]" data-testid="shot-diff">
      <div className="grid grid-cols-[1fr_minmax(0,1.3fr)_1fr] items-center px-3 py-2 border-b border-white/10">
        <span className={cx('font-semibold', lq > rq && 'text-success')}>{leftLabel} · {lq}</span>
        <span className="text-center text-white/70">{verdict}</span>
        <span className={cx('font-semibold text-right', rq > lq && 'text-success')}>{rightLabel} · {rq}</span>
      </div>
      {diffs.length === 0 ? <p className="text-center text-white/60 py-2">No measured difference: choose by the moment.</p> : (
        <ul className="max-h-[132px] overflow-auto py-1">
          {diffs.map((d) => (
            <li key={d.term} className="grid grid-cols-[1fr_minmax(0,1.3fr)_1fr] items-center px-3 py-0.5">
              <Side text={d.left} win={d.better === 'left'} />
              <span className="text-center text-white/70">{d.label} <span className="text-white/40">({d.pts} pts)</span></span>
              <Side text={d.right} win={d.better === 'right'} right />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Side({ text, win, right }: { text: string; win: boolean; right?: boolean }) {
  return (
    <span className={cx('flex items-center gap-1', right && 'justify-end', win ? 'text-success font-medium' : 'text-white/60')}>
      {win && !right && <Check className="size-3.5" />}{text}{win && right && <Check className="size-3.5" />}
    </span>
  )
}

/* ---------- Faces grid ---------- */

interface Column { key: string; label: PersonLabel | null; cx: number; cy: number; n: number }
interface Row { m: Member; cells: Record<string, FaceBox> }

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

const STATE_RING: Record<string, string> = { closed: 'ring-2 ring-error', half: 'ring-1 ring-warning/50', turned: 'ring-2 ring-warning', covered: 'ring-2 ring-warning' }
/** States the score counts against a shot; half-closed eyes are shown faintly but not counted. */
const COUNTED = new Set(['closed', 'turned', 'covered'])
const stateOf = (f: FaceBox) => (f.state?.turned ? 'turned' : f.state?.eyes === 'closed' ? 'closed' : f.state?.eyes === 'half' ? 'half' : f.state?.covered ? 'covered' : 'ok')
const STATE_TEXT: Record<string, string> = { closed: 'Eyes closed', half: 'Eyes half closed', turned: 'Turned away or hidden', covered: 'Partly covered', ok: 'Eyes open' }

/**
 * Every shot of a group as a row of its main faces, cropped from the original, so blinks in a 40-person photo
 * show at a glance. Red ring = eyes closed; amber = half closed, turned away or covered.
 */
export function FacesGrid({ members, faces, projectId, currentId, onPick, onDecide }: {
  members: Member[]; faces: Record<number, FaceBox[]>; projectId: number; currentId: number
  onPick: (id: number) => void; onDecide?: (m: Member, d: 'keep' | 'reject' | null) => void
}) {
  const { columns, rows } = useMemo(() => buildFaceColumns(members, faces), [members, faces])
  const curRef = useRef<HTMLDivElement>(null)
  useEffect(() => { curRef.current?.scrollIntoView({ block: 'nearest' }) }, [currentId])
  if (columns.length === 0) return <p className="m-auto text-white/60 text-[13px]">No faces were found in these shots.</p>
  return (
    <div className="flex-1 min-h-0 overflow-auto px-4" data-testid="faces-grid">
      <table className="border-separate border-spacing-y-1 text-white/90 text-[12px]">
        <thead className="sticky top-0 bg-black z-10">
          <tr>
            <th className="text-left font-normal text-white/50 pr-3 sticky left-0 bg-black">Shot</th>
            {columns.map((c) => <th key={c.key} className="font-normal text-white/50 capitalize px-0.5">{c.label ?? ''}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const d = r.m.selection?.decision
            const problems = Object.values(r.cells).filter((f) => COUNTED.has(stateOf(f))).length
            return (
              <tr key={r.m.imageId} className={cx(r.m.imageId === currentId && 'bg-white/10', d === 'reject' && 'opacity-50')}>
                <td className="pr-3 sticky left-0 bg-black align-middle">
                  <div ref={r.m.imageId === currentId ? curRef : undefined} className="flex items-center gap-2 w-[250px]">
                    <button onClick={() => onPick(r.m.imageId)} className="relative h-12 aspect-[4/3] shrink-0 rounded overflow-hidden" title="Open this shot">
                      {r.m.hasThumb && <img src={thumbUrl(projectId, r.m.imageId)} alt="" className="size-full object-cover" />}
                      {d === 'keep' && <span className="absolute bottom-0.5 right-0.5 size-4 rounded-full bg-success flex items-center justify-center"><Check className="size-3" /></span>}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="truncate">{r.m.filename}</div>
                      <div className="text-[11px] text-white/50">{r.m.quality ? `${r.m.quality.score}${r.m.quality.rank === 1 ? ' ★' : ''} · ` : ''}{problems ? <span className="text-warning">{problems} face{problems === 1 ? '' : 's'} to check</span> : 'all clear'}</div>
                    </div>
                    {onDecide && (d === 'keep'
                      ? <button onClick={() => onDecide(r.m, 'reject')} className="h-7 px-2 rounded bg-white/10 hover:bg-white/20 flex items-center gap-1" title="Leave out (nothing is deleted)"><X className="size-3.5" /></button>
                      : <button onClick={() => onDecide(r.m, 'keep')} className="h-7 px-2 rounded bg-primary hover:opacity-90 flex items-center gap-1" title="Keep this shot"><Check className="size-3.5" /></button>)}
                  </div>
                </td>
                <FaceCells m={r.m} projectId={projectId} columns={columns} cells={r.cells} />
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

const TILE = 64

function FaceCells({ m, projectId, columns, cells }: { m: Member; projectId: number; columns: Column[]; cells: Record<string, FaceBox> }) {
  const refs = useRef<Record<string, HTMLCanvasElement | null>>({})
  useEffect(() => {
    const job = { cancelled: false }
    const boxes = columns.map((c) => [c.key, cells[c.key]] as const).filter((e): e is readonly [string, FaceBox] => !!e[1])
    void faceCrops(m, projectId, boxes.map(([, f]) => f), job).then((crops) => {
      if (job.cancelled) return
      const dpr = window.devicePixelRatio || 1
      for (const [key, f] of boxes) {
        const cv = refs.current[key], crop = crops.get(f.id)
        if (!cv || !crop) continue
        cv.width = cv.height = Math.round(TILE * dpr)
        cv.getContext('2d')!.drawImage(crop, 0, 0, cv.width, cv.height)
      }
    })
    return () => { job.cancelled = true }
  }, [m, projectId, columns, cells])
  return <>{columns.map((c) => {
    const f = cells[c.key]
    const st = f ? stateOf(f) : null
    return (
      <td key={c.key} className="px-0.5 align-middle">
        {f ? <canvas ref={(el) => { refs.current[c.key] = el }} title={STATE_TEXT[st!]} style={{ width: TILE, height: TILE }}
          className={cx('block rounded bg-white/5', st !== 'ok' && STATE_RING[st!])} />
          : <div style={{ width: TILE, height: TILE }} className="rounded border border-dashed border-white/10" title="Not in this shot" />}
      </td>
    )
  })}</>
}

/** Small face crops, kept while the app runs so Keep / Leave out does not decode the originals again. */
const crops = new Map<number, ImageBitmap>()
const CROP_PX = 160
const MAX_CROPS = 1500

/** Crops the given faces of one shot: from the original when the browser can read it, else the thumbnail. */
type Shot = Pick<Member, 'imageId' | 'filename'>
type Box = Pick<FaceBox, 'id' | 'x' | 'y' | 'w' | 'h'>
async function faceCrops(m: Shot, projectId: number, faces: Box[], job: { cancelled: boolean }): Promise<Map<number, ImageBitmap>> {
  if (faces.every((f) => crops.has(f.id))) return crops
  const bmp = await loadBitmap(m, projectId, job)
  if (!bmp) return crops
  try {
    // Forget the oldest crops (not close: a row may be drawing them right now; unreferenced ones are garbage-collected).
    for (const k of crops.keys()) { if (crops.size <= MAX_CROPS) break; crops.delete(k) }
    await Promise.all(faces.filter((f) => !crops.has(f.id)).map(async (f) => {
      // A square around the face with a margin, so eyes and expression are readable.
      const side = Math.max(f.w * bmp.width, f.h * bmp.height) * 1.35
      const sx = (f.x + f.w / 2) * bmp.width - side / 2, sy = (f.y + f.h / 2) * bmp.height - side / 2
      crops.set(f.id, await createImageBitmap(bmp, Math.round(sx), Math.round(sy), Math.max(1, Math.round(side)), Math.max(1, Math.round(side)), { resizeWidth: CROP_PX, resizeHeight: CROP_PX, resizeQuality: 'high' }))
    }))
  } finally { bmp.close() }
  return crops
}

/** Decodes a shot, two at a time to bound memory (a 24 MP photo is ~100 MB decoded). An <img> is used rather than fetch:
 *  the app's CSP allows pixvani-media: for images only, and the element applies the EXIF orientation like the viewer does. */
let active = 0
const waiting: (() => void)[] = []
async function loadBitmap(m: Shot, projectId: number, job: { cancelled: boolean }): Promise<ImageBitmap | null> {
  if (active >= 2) await new Promise<void>((r) => waiting.push(r))
  active++
  try {
    if (job.cancelled) return null // the grid closed while this shot was waiting
    for (const url of PREVIEWABLE.test(m.filename) ? [origUrl(m.imageId), thumbUrl(projectId, m.imageId)] : [thumbUrl(projectId, m.imageId)]) {
      try {
        const img = new Image()
        img.src = url
        await img.decode()
        return await createImageBitmap(img)
      } catch { /* try the next source */ }
    }
    return null
  } finally {
    active--
    waiting.shift()?.()
  }
}

/**
 * One face, cropped from the original photo (sharp even for a small face in a 24 MP shot), drawn round.
 * `placeholder` shows until the crop is ready (e.g. the quick crop from the thumbnail).
 */
export function FaceAvatar({ projectId, shot, face, size, placeholder, className }: {
  projectId: number; shot: Shot; face: Box; size: number; placeholder?: React.ReactNode; className?: string
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [ready, setReady] = useState(false)
  // Decode only once on screen: a scrolling list of people would otherwise open every original at once.
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = ref.current?.parentElement
    if (!el || seen) return
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect() } }, { rootMargin: '100px' })
    io.observe(el)
    return () => io.disconnect()
  }, [seen])
  useEffect(() => {
    if (!seen) return
    const job = { cancelled: false }
    setReady(false)
    void faceCrops(shot, projectId, [face], job).then((all) => {
      const crop = all.get(face.id), cv = ref.current
      if (job.cancelled || !crop || !cv) return
      const dpr = window.devicePixelRatio || 1
      cv.width = cv.height = Math.round(size * dpr)
      cv.getContext('2d')!.drawImage(crop, 0, 0, cv.width, cv.height)
      setReady(true)
    })
    return () => { job.cancelled = true }
  }, [seen, projectId, shot.imageId, face.id, size]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={cx('relative rounded-full overflow-hidden bg-bg', className)} style={{ width: size, height: size }}>
      {!ready && placeholder}
      <canvas ref={ref} style={{ width: size, height: size }} className={cx('absolute inset-0', !ready && 'invisible')} />
    </div>
  )
}
