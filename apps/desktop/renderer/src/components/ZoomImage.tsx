import { Maximize, Minus, Plus } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cx } from '../lib/format'

/**
 * Zoom state of a photo, independent of its size so two photos can share it (compare: both zoom to the same spot).
 * z: magnification relative to "fit" (1 = whole photo visible). cx, cy: the point of the photo at the centre of the
 * frame, 0..1.
 */
export interface ZoomView { z: number; cx: number; cy: number }
export const FIT: ZoomView = { z: 1, cx: 0.5, cy: 0.5 }
const MAX_Z = 12

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/**
 * A photo that can be zoomed and moved, for checking eyes and focus.
 * - Click: zoom to 100% (actual pixels) at that point; click again: fit.
 * - Scroll or pinch: zoom around the pointer; scroll while zoomed (two fingers): move. Drag: move.
 * - Keys (with `keys`): Z 100% / fit · + and − zoom · 0 fit.
 * Shows the thumbnail at once and swaps to the full original (fullSrc) when it has loaded.
 */
export function ZoomImage({ thumbSrc, fullSrc, zoomSrc, alt, naturalWidth, view, onView, keys, className, children }: {
  thumbSrc?: string; fullSrc?: string
  /** A sharper source loaded only once zoomed in (a RAW developed at full size: about a second). */
  zoomSrc?: string
  alt: string
  /** Width of the original in pixels, for "100%" before the original has loaded (or when only a thumbnail exists). */
  naturalWidth?: number | null
  view: ZoomView; onView: (v: ZoomView) => void; keys?: boolean; className?: string
  /** Drawn over the photo in its own coordinates (e.g. a face box in % of the photo); follows zoom and pan. */
  children?: React.ReactNode
}) {
  const frame = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  const [ratio, setRatio] = useState<number | null>(null) // photo width / height
  const [natW, setNatW] = useState<number | null>(null)
  const [full, setFull] = useState(false)
  const [wantZoom, setWantZoom] = useState(false)
  const [zoomed, setZoomed] = useState(false)
  const drag = useRef<{ x: number; y: number; v: ZoomView; moved: boolean } | null>(null)

  useEffect(() => { setFull(false); setRatio(null); setNatW(null); setWantZoom(false); setZoomed(false) }, [thumbSrc, fullSrc, zoomSrc])
  useEffect(() => { if (view.z > 1 && zoomSrc) setWantZoom(true) }, [view.z, zoomSrc])
  useLayoutEffect(() => {
    const el = frame.current
    if (!el) return
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    setBox({ w: el.clientWidth, h: el.clientHeight })
    return () => ro.disconnect()
  }, [])

  // Size of the photo at "fit", then on screen.
  const r = ratio ?? 4 / 3
  const fitW = box.w && box.h ? Math.min(box.w, box.h * r) : 0
  const fitH = fitW / r
  const dispW = fitW * view.z, dispH = fitH * view.z
  // Keep the photo covering the frame: the centre point cannot move past where an edge would show.
  const limit = useCallback((v: ZoomView): ZoomView => {
    const z = clamp(v.z, 1, MAX_Z)
    const w = fitW * z, h = fitH * z
    return {
      z,
      cx: w <= box.w ? 0.5 : clamp(v.cx, box.w / (2 * w), 1 - box.w / (2 * w)),
      cy: h <= box.h ? 0.5 : clamp(v.cy, box.h / (2 * h), 1 - box.h / (2 * h))
    }
  }, [fitW, fitH, box.w, box.h])
  const v = limit(view)
  // Width of the photo itself: the larger of what is known (a RAW's preview is smaller than the RAW).
  const nat = Math.max(natW ?? 0, naturalWidth ?? 0)
  const actual = nat > 0 && fitW > 0 ? nat / fitW : 3 // z at 100%
  const pct = fitW && nat ? Math.round((dispW / nat) * 100) : null

  /** Zoom to z keeping the photo point under (px, py) (frame pixels; default the centre) where it is. */
  const zoomAt = useCallback((z: number, px = box.w / 2, py = box.h / 2) => {
    const cur = limit(view)
    const w0 = fitW * cur.z, h0 = fitH * cur.z
    const u = cur.cx + (px - box.w / 2) / w0, w = cur.cy + (py - box.h / 2) / h0
    const nz = clamp(z, 1, MAX_Z)
    onView(limit({ z: nz, cx: u - (px - box.w / 2) / (fitW * nz), cy: w - (py - box.h / 2) / (fitH * nz) }))
  }, [view, limit, fitW, fitH, box.w, box.h, onView])

  // Wheel needs a non-passive listener to stop the page scrolling.
  const wheel = useRef<(e: WheelEvent) => void>(() => undefined)
  wheel.current = (e: WheelEvent) => {
    if (!fitW) return
    e.preventDefault()
    const rect = frame.current!.getBoundingClientRect()
    if (e.ctrlKey || v.z <= 1) zoomAt(v.z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), e.clientX - rect.left, e.clientY - rect.top)
    else onView(limit({ ...v, cx: v.cx + e.deltaX / dispW, cy: v.cy + e.deltaY / dispH }))
  }
  useEffect(() => {
    const el = frame.current
    if (!el) return
    const h = (e: WheelEvent) => wheel.current(e)
    el.addEventListener('wheel', h, { passive: false })
    return () => el.removeEventListener('wheel', h)
  }, [])

  const keyRef = useRef<(e: KeyboardEvent) => void>(() => undefined)
  keyRef.current = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const t = e.target instanceof Element ? e.target : null
    if (t?.closest('input, select, textarea, [contenteditable]')) return
    const k = e.key.toLowerCase()
    if (k === 'z') onView(v.z > 1 ? FIT : limit({ ...v, z: actual }))
    else if (k === '+' || k === '=') zoomAt(v.z * 1.5)
    else if (k === '-' || k === '_') zoomAt(v.z / 1.5)
    else if (k === '0') onView(FIT)
    else return
    e.preventDefault()
  }
  useEffect(() => {
    if (!keys) return
    const h = (e: KeyboardEvent) => keyRef.current(e)
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [keys])

  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    drag.current = { x: e.clientX, y: e.clientY, v, moved: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onMoveP = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    if (!d.moved && Math.hypot(dx, dy) < 4) return
    d.moved = true
    if (d.v.z > 1) onView(limit({ ...d.v, cx: d.v.cx - dx / (fitW * d.v.z), cy: d.v.cy - dy / (fitH * d.v.z) }))
  }
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current
    drag.current = null
    if (!d || d.moved) return
    const rect = frame.current!.getBoundingClientRect()
    if (v.z > 1) onView(FIT)
    else zoomAt(Math.max(actual, 2), e.clientX - rect.left, e.clientY - rect.top)
  }

  const left = box.w / 2 - v.cx * dispW, top = box.h / 2 - v.cy * dispH
  const geo = { width: dispW, height: dispH, left, top }
  const loaded = (img: HTMLImageElement, isFull: boolean) => {
    if (img.naturalWidth && img.naturalHeight) setRatio(img.naturalWidth / img.naturalHeight)
    if (isFull) { setNatW(img.naturalWidth); setFull(true) }
  }
  return (
    <div ref={frame} data-testid="zoom-image" className={cx('relative w-full h-full overflow-hidden select-none touch-none', v.z > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in', className)}
      onPointerDown={onDown} onPointerMove={onMoveP} onPointerUp={onUp} onPointerCancel={() => { drag.current = null }}
      onDoubleClick={(e) => e.stopPropagation()}>
      {thumbSrc && <img src={thumbSrc} alt="" draggable={false} onLoad={(e) => { if (!full) loaded(e.currentTarget, false) }}
        className={cx('absolute max-w-none', (full || zoomed || !fitW) && 'invisible')} style={geo} />}
      {fullSrc && <img src={fullSrc} alt={alt} draggable={false} onLoad={(e) => loaded(e.currentTarget, true)}
        className={cx('absolute max-w-none', (!full || zoomed || !fitW) && 'invisible')} style={geo} />}
      {zoomSrc && wantZoom && <img src={zoomSrc} alt="" draggable={false} onLoad={(e) => { setNatW(e.currentTarget.naturalWidth); setZoomed(true) }}
        className={cx('absolute max-w-none', (!zoomed || !fitW) && 'invisible')} style={geo} data-testid="zoom-src" />}
      {wantZoom && !zoomed && <span className="absolute top-2 left-2 text-[11px] px-2 py-0.5 rounded-full bg-black/60 text-white flex items-center gap-1.5">
        <span className="size-3 rounded-full border-2 border-white/80 border-t-transparent animate-spin" />Developing the RAW at full size…</span>}
      {children && fitW > 0 && <div className="absolute pointer-events-none" style={geo}>{children}</div>}
      <div className="absolute bottom-2 right-2 flex items-center gap-0.5 rounded-full bg-black/60 text-white text-[11px] p-0.5" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
        <button aria-label="Zoom out (−)" title="Zoom out (−)" disabled={v.z <= 1} onClick={() => zoomAt(v.z / 1.5)} className="size-6 rounded-full hover:bg-white/15 flex items-center justify-center disabled:opacity-40"><Minus className="size-3.5" /></button>
        <button aria-label="Actual size or fit (Z)" title="100% / fit (Z)" onClick={() => onView(v.z > 1 ? FIT : limit({ ...v, z: actual }))} className="min-w-12 h-6 px-1.5 rounded-full hover:bg-white/15 tabular-nums" data-testid="zoom-level">
          {v.z <= 1 ? 'Fit' : pct != null ? `${pct}%` : `${v.z.toFixed(1)}×`}
        </button>
        <button aria-label="Zoom in (+)" title="Zoom in (+)" disabled={v.z >= MAX_Z} onClick={() => zoomAt(v.z * 1.5)} className="size-6 rounded-full hover:bg-white/15 flex items-center justify-center disabled:opacity-40"><Plus className="size-3.5" /></button>
        {v.z > 1 && <button aria-label="Fit (0)" title="Fit (0)" onClick={() => onView(FIT)} className="size-6 rounded-full hover:bg-white/15 flex items-center justify-center"><Maximize className="size-3.5" /></button>}
      </div>
    </div>
  )
}
