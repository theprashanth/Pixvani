import { Check, ChevronDown, ChevronLeft, ChevronRight, Columns2, Heart, Maximize2, Redo2, TriangleAlert, Undo2, Users, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { PersonCluster, PhotoMark, ReviewPhoto } from '@shared/types'
import { ColorDot, markForKey, Stars } from './Marks'
import { api, call } from '../services/api'
import { useApp } from '../stores/app'
import { cx, formatCount } from '../lib/format'
import { photoSources, thumbUrl } from '../lib/progress'
import { FIT, ZoomImage, type ZoomView } from './ZoomImage'

/**
 * Phase 7 review workspace: every photo of a project in a virtualised grid (only visible rows are rendered), with
 * keyboard culling, a full-size preview, side-by-side compare and undo/redo of every keep / leave-out / favourite.
 *
 * Keys: ← → ↑ ↓ move · Space preview · P keep · X leave out · A automatic · F favourite · 1–5 stars, 0 none · 6–9 colour · C compare
 *       (in compare: 1 keep left, 2 keep right, 3 keep both) · Esc close · ⌘Z undo · ⇧⌘Z redo
 */
type Filter = 'all' | 'keep' | 'reject' | 'review' | 'favourite' | 'rated'
type Decision = 'keep' | 'reject' | null
type Op = { kind: 'decision'; ids: number[]; before: Decision[]; after: Decision[] } | { kind: 'fav'; id: number; before: boolean; after: boolean }
  | { kind: 'mark'; id: number; before: PhotoMark; after: PhotoMark }

const TILE_W = 168, TILE_H = 126, GAP = 8
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' }, { key: 'keep', label: 'Kept' }, { key: 'reject', label: 'Left out' }, { key: 'review', label: 'To check' }, { key: 'favourite', label: 'Favourites' }, { key: 'rated', label: 'Rated or labelled' }
]
const userChoice = (p: ReviewPhoto): Decision => (p.selection.auto ? null : (p.selection.decision as Decision))

const personName = (p: PersonCluster) => (p.label ? p.label[0].toUpperCase() + p.label.slice(1) : `Person ${p.id}`)

export function ReviewGrid({ projectId, locked, onChanged, people = [], person = null, onPerson, renderAvatar }: {
  projectId: number; locked: boolean; onChanged?: () => void
  /** "Who's in it": the people to pick from, the one picked (cluster id) and how to draw a person's picture. */
  people?: PersonCluster[]; person?: number | null; onPerson?: (id: number | null) => void; renderAvatar?: (p: PersonCluster, size: number) => ReactNode
}) {
  const toast = useApp((s) => s.toast)
  const [photos, setPhotos] = useState<ReviewPhoto[] | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [cursor, setCursor] = useState(0)
  const [view, setView] = useState<'grid' | 'preview' | 'compare'>('grid')
  // Zoom stays while moving between photos (check the same face across a burst) and is shared in compare.
  const [zoom, setZoom] = useState<ZoomView>(FIT)
  useEffect(() => { if (view === 'grid') setZoom(FIT) }, [view])
  const [undo, setUndo] = useState<Op[]>([])
  const [redo, setRedo] = useState<Op[]>([])
  const scroller = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 900, h: 600, top: 0 })

  const reload = useCallback(async () => { setPhotos(await call(api().selection.photos(projectId))) }, [projectId])
  useEffect(() => { void reload().catch((e) => toast('error', e.message)) }, [reload, toast])

  // A picked person narrows every filter (and its count) to the photos they are in.
  const ofPerson = useMemo(() => (person == null ? photos ?? [] : (photos ?? []).filter((p) => p.people.includes(person))), [photos, person])
  const list = useMemo(() => ofPerson.filter((p) =>
    filter === 'all' ? true : filter === 'favourite' ? p.favourite : filter === 'rated' ? p.rating > 0 || !!p.color : filter === 'review' ? p.selection.review : p.selection.decision === filter), [ofPerson, filter])
  useEffect(() => { setCursor(0); scroller.current?.scrollTo({ top: 0 }) }, [person])
  const [picking, setPicking] = useState(false)
  const picked = person == null ? null : people.find((p) => p.id === person) ?? null
  const cur = list[Math.min(cursor, list.length - 1)]
  const counts = useMemo(() => {
    const ps = ofPerson
    return { all: ps.length, keep: ps.filter((p) => p.selection.decision === 'keep').length, reject: ps.filter((p) => p.selection.decision === 'reject').length, review: ps.filter((p) => p.selection.review).length, favourite: ps.filter((p) => p.favourite).length, rated: ps.filter((p) => p.rating > 0 || !!p.color).length }
  }, [ofPerson])

  // Layout for virtualisation.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const ro = new ResizeObserver(() => setBox((b) => ({ ...b, w: el.clientWidth, h: el.clientHeight })))
    ro.observe(el)
    return () => ro.disconnect()
  }, [photos])
  const cols = Math.max(1, Math.floor((box.w - GAP) / (TILE_W + GAP)))
  const rows = Math.ceil(list.length / cols)
  const first = Math.max(0, Math.floor(box.top / (TILE_H + GAP)) - 2)
  const last = Math.min(rows, Math.ceil((box.top + box.h) / (TILE_H + GAP)) + 2)

  // Keep the cursor visible.
  useEffect(() => {
    const el = scroller.current
    if (!el || view !== 'grid') return
    const y = Math.floor(cursor / cols) * (TILE_H + GAP)
    if (y < el.scrollTop) el.scrollTop = y
    else if (y + TILE_H > el.scrollTop + el.clientHeight) el.scrollTop = y + TILE_H + GAP - el.clientHeight
  }, [cursor, cols, view])
  useEffect(() => { setCursor(0) }, [filter])

  // --- edits (optimistic, then refreshed from the main process) ---
  const refreshSoon = useRef<number | undefined>(undefined)
  const settle = () => { window.clearTimeout(refreshSoon.current); refreshSoon.current = window.setTimeout(() => { void reload(); onChanged?.() }, 350) }
  const applyDecision = async (ids: number[], ds: Decision[]) => {
    setPhotos((ps) => ps && ps.map((p) => {
      const k = ids.indexOf(p.imageId)
      if (k < 0 || ds[k] == null) return p
      return { ...p, selection: { ...p.selection, decision: ds[k]!, auto: false, review: false, reason: ds[k] === 'keep' ? 'Kept by you.' : 'Left out by you.' } }
    }))
    for (const [k, id] of ids.entries()) await call(api().selection.set(id, ds[k]))
    settle()
  }
  const applyFav = async (id: number, on: boolean) => {
    setPhotos((ps) => ps && ps.map((p) => (p.imageId === id ? { ...p, favourite: on } : p)))
    await call(api().selection.setFavourite(id, on))
  }
  const applyMark = async (id: number, m: PhotoMark) => {
    setPhotos((ps) => ps && ps.map((p) => (p.imageId === id ? { ...p, ...m } : p)))
    await call(api().selection.setMark(id, m))
  }
  const run = async (op: Op, dir: 'do' | 'undo') => {
    try {
      if (op.kind === 'decision') await applyDecision(op.ids, dir === 'do' ? op.after : op.before)
      else if (op.kind === 'mark') await applyMark(op.id, dir === 'do' ? op.after : op.before)
      else await applyFav(op.id, dir === 'do' ? op.after : op.before)
    } catch (e) { toast('error', (e as Error).message); void reload() }
  }
  const act = (op: Op) => { if (locked) return; setUndo((u) => [...u.slice(-199), op]); setRedo([]); void run(op, 'do') }
  const decide = (ps: ReviewPhoto[], ds: Decision[]) => act({ kind: 'decision', ids: ps.map((p) => p.imageId), before: ps.map(userChoice), after: ds })
  const doUndo = () => { const op = undo[undo.length - 1]; if (!op) return; setUndo((u) => u.slice(0, -1)); setRedo((r) => [...r, op]); void run(op, 'undo') }
  const doRedo = () => { const op = redo[redo.length - 1]; if (!op) return; setRedo((r) => r.slice(0, -1)); setUndo((u) => [...u, op]); void run(op, 'do') }

  // Compare partner: the next photo of the same group if there is one, else the next photo.
  const pair = useMemo(() => {
    if (!cur) return null
    const i = list.indexOf(cur)
    return (cur.groupId != null ? list.slice(i + 1).find((p) => p.groupId === cur.groupId) : null) ?? list[i + 1] ?? null
  }, [cur, list])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target instanceof Element ? e.target : null
      if (t?.closest('input, select, textarea, [contenteditable]')) return
      if (!cur) return
      const k = e.key.toLowerCase()
      if ((e.metaKey || e.ctrlKey) && k === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const move = (d: number) => { e.preventDefault(); setCursor((c) => Math.max(0, Math.min(list.length - 1, c + d))) }
      if (k === 'arrowright') move(1)
      else if (k === 'arrowleft') move(-1)
      else if (k === 'arrowdown' && view === 'grid') move(cols)
      else if (k === 'arrowup' && view === 'grid') move(-cols)
      else if (k === ' ') { e.preventDefault(); setView((v) => (v === 'preview' ? 'grid' : 'preview')) }
      else if (k === 'escape') setView('grid')
      else if (k === 'c') setView((v) => (v === 'compare' ? 'grid' : pair ? 'compare' : v))
      else if (k === 'f') act({ kind: 'fav', id: cur.imageId, before: cur.favourite, after: !cur.favourite })
      else if (view === 'compare' && pair && ['1', '2', '3'].includes(k)) decide([cur, pair], k === '1' ? ['keep', 'reject'] : k === '2' ? ['reject', 'keep'] : ['keep', 'keep'])
      else if (k === 'p') decide([cur], ['keep'])
      else if (view !== 'compare' && markForKey(k, cur)) {
        const before = { rating: cur.rating, color: cur.color }
        act({ kind: 'mark', id: cur.imageId, before, after: { ...before, ...markForKey(k, cur) } })
      }
      else if (k === 'x') decide([cur], ['reject'])
      else if (k === 'a') decide([cur], [null])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!photos) return <p className="text-[13px] text-muted p-4">Loading photos…</p>

  return (
    <div className="flex flex-col gap-3" data-testid="review-grid">
      <div className="flex items-center gap-2 flex-wrap">
        {FILTERS.map((f) => (
          <button key={f.key} onClick={() => setFilter(f.key)} className={cx('h-8 px-3 rounded-full text-[12px] border', filter === f.key ? 'bg-primary text-white border-primary' : 'border-line hover:bg-bg')}>
            {f.label} <span className="opacity-70">{formatCount(counts[f.key])}</span>
          </button>
        ))}
        <span className="flex-1" />
        {onPerson && (people.length > 0 || person != null) && (
          <div className="relative">
            {person != null ? (
              <span className="h-8 pl-1 pr-1 rounded-full border border-primary bg-primary/10 text-[12px] flex items-center gap-1.5" data-testid="person-filter">
                <button onClick={() => setPicking((v) => !v)} className="flex items-center gap-1.5" aria-label="Pick another person">
                  {picked && renderAvatar?.(picked, 24)}<span className="font-medium">{picked ? personName(picked) : 'One person'}</span>
                  <span className="opacity-70">{formatCount(ofPerson.length)}</span>
                </button>
                <button aria-label="Show everyone" title="Show everyone" onClick={() => { onPerson(null); setPicking(false) }} className="size-6 rounded-full hover:bg-bg flex items-center justify-center"><X className="size-3.5" /></button>
              </span>
            ) : (
              <button onClick={() => setPicking((v) => !v)} className="h-8 px-3 rounded-full border border-line hover:bg-bg text-[12px] flex items-center gap-1.5" data-testid="person-filter">
                <Users className="size-3.5" />Person<ChevronDown className="size-3.5" />
              </button>
            )}
            {picking && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setPicking(false)} />
                <div className="absolute right-0 top-9 z-30 w-[340px] max-h-[360px] overflow-y-auto rounded-xl border border-line bg-card shadow-lg p-2" data-testid="person-picker">
                  <p className="text-[11px] text-muted px-1 pb-1.5">Show every photo of one person</p>
                  <div className="grid grid-cols-[repeat(5,minmax(0,1fr))] gap-1">
                    {people.map((p) => (
                      <button key={p.id} aria-label={`Photos of ${personName(p)}`} onClick={() => { onPerson(p.id); setPicking(false) }} title={`${personName(p)} · ${p.photoCount} photos`}
                        className={cx('flex flex-col items-center gap-0.5 p-1 rounded-lg hover:bg-bg', p.id === person && 'bg-primary/10')}>
                        {renderAvatar?.(p, 40)}
                        <span className="text-[10px] text-fg-2 truncate max-w-full">{p.label ? personName(p) : formatCount(p.photoCount)}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        )}
        <button aria-label="Undo" title="Undo (⌘Z)" disabled={!undo.length || locked} onClick={doUndo} className="size-8 rounded-full border border-line flex items-center justify-center disabled:opacity-40"><Undo2 className="size-4" /></button>
        <button aria-label="Redo" title="Redo (⇧⌘Z)" disabled={!redo.length || locked} onClick={doRedo} className="size-8 rounded-full border border-line flex items-center justify-center disabled:opacity-40"><Redo2 className="size-4" /></button>
      </div>
      <p className="text-[11px] text-muted">← → ↑ ↓ move · Space preview · P keep · X leave out · A automatic · F favourite · 1–5 stars (0 none) · 6–9 colour label · C compare · ⌘Z undo · ⇧⌘Z redo. Nothing is deleted.</p>

      <div ref={scroller} onScroll={(e) => { const top = e.currentTarget.scrollTop; setBox((b) => ({ ...b, top })) }} className="relative h-[calc(100vh-260px)] min-h-[360px] overflow-auto rounded-xl border border-line bg-card">
        <div style={{ height: rows * (TILE_H + GAP) + GAP }} className="relative">
          {list.slice(first * cols, last * cols).map((p, k) => {
            const i = first * cols + k
            return (
              <Tile key={p.imageId} p={p} projectId={projectId} active={cur?.imageId === p.imageId}
                style={{ position: 'absolute', left: GAP + (i % cols) * (TILE_W + GAP), top: GAP + Math.floor(i / cols) * (TILE_H + GAP), width: TILE_W, height: TILE_H }}
                onClick={() => { if (cur?.imageId === p.imageId) setView('preview'); else setCursor(i) }} onOpen={() => { setCursor(i); setView('preview') }} />
            )
          })}
        </div>
        {list.length === 0 && <p className="absolute inset-0 m-auto h-fit text-center text-[13px] text-muted">No photos here.</p>}
      </div>

      {cur && <div className="text-[12px] text-fg-2" data-testid="review-current">
        <strong className="text-fg">{cur.filename}</strong> · {cur.selection.decision === 'keep' ? 'Kept' : cur.selection.decision === 'reject' ? 'Left out' : 'Your choice'}{!cur.selection.auto && ' (by you)'} — {cur.selection.reason}
      </div>}

      {view !== 'grid' && cur && (
        <div className="fixed inset-0 z-50 bg-black flex flex-col" role="dialog" aria-label={view === 'compare' ? 'Compare photos' : 'Photo preview'} onClick={() => setView('grid')}>
          <div className="flex items-center gap-2 px-4 pt-3 text-white text-[13px]" onClick={(e) => e.stopPropagation()} data-testid="preview-bar">
            <button aria-label="Previous photo" title="Previous (←)" disabled={cursor <= 0} onClick={() => setCursor((c) => Math.max(0, c - 1))} className="size-9 rounded-full hover:bg-white/15 flex items-center justify-center disabled:opacity-30"><ChevronLeft className="size-5" /></button>
            <span className="tabular-nums text-white/70 min-w-[90px] text-center">{formatCount(Math.min(cursor, list.length - 1) + 1)} of {formatCount(list.length)}</span>
            <button aria-label="Next photo" title="Next (→)" disabled={cursor >= list.length - 1} onClick={() => setCursor((c) => Math.min(list.length - 1, c + 1))} className="size-9 rounded-full hover:bg-white/15 flex items-center justify-center disabled:opacity-30"><ChevronRight className="size-5" /></button>
            <span className="flex-1" />
            {view === 'preview' && (
              <>
                <button disabled={locked} onClick={() => decide([cur], ['keep'])} className={cx('h-8 px-3 rounded-full flex items-center gap-1.5 border', cur.selection.decision === 'keep' ? 'bg-success border-success' : 'border-white/30 hover:bg-white/15')}><Check className="size-4" />Keep <kbd className="opacity-60">P</kbd></button>
                <button disabled={locked} onClick={() => decide([cur], ['reject'])} className={cx('h-8 px-3 rounded-full flex items-center gap-1.5 border', cur.selection.decision === 'reject' ? 'bg-white/25 border-white/40' : 'border-white/30 hover:bg-white/15')}><X className="size-4" />Leave out <kbd className="opacity-60">X</kbd></button>
                <button onClick={() => act({ kind: 'fav', id: cur.imageId, before: cur.favourite, after: !cur.favourite })} aria-label="Favourite" title="Favourite (F)" className="size-8 rounded-full border border-white/30 hover:bg-white/15 flex items-center justify-center"><Heart className={cx('size-4', cur.favourite && 'fill-current text-[#e5484d]')} /></button>
                {pair && <button onClick={() => setView('compare')} title="Compare side by side (C)" className="h-8 px-3 rounded-full border border-white/30 hover:bg-white/15 flex items-center gap-1.5"><Columns2 className="size-4" />Compare</button>}
              </>
            )}
            <button aria-label="Close" title="Close (Esc)" onClick={() => setView('grid')} className="size-9 rounded-full hover:bg-white/15 flex items-center justify-center"><X className="size-5" /></button>
          </div>
          <div className="flex-1 flex gap-2 p-4 min-h-0" onClick={(e) => e.stopPropagation()}>
            {(view === 'compare' && pair ? [cur, pair] : [cur]).map((p, side) => <Big key={p.imageId} p={p} projectId={projectId} label={view === 'compare' ? String(side + 1) : null} zoom={zoom} onZoom={setZoom} keys={side === 0} />)}
          </div>
          <div className="text-center text-[12px] text-white/70 pb-4">
            {view === 'compare' ? '1 keep left · 2 keep right · 3 keep both · ← → next pair · click, scroll or Z zoom (both sides) · C or Esc close' : 'P keep · X leave out · F favourite · 1–5 stars · 6–9 colour · ← → next · click, scroll or Z zoom · C compare · Space or Esc close'}
          </div>
        </div>
      )}
    </div>
  )
}

function Mark({ p, inline }: { p: ReviewPhoto; inline?: boolean }) {
  return (
    <span className={cx('flex gap-1', inline ? 'inline-flex align-middle ml-2' : 'absolute top-1 right-1')}>
      {p.favourite && <span className="size-5 rounded-full bg-black/60 text-white flex items-center justify-center" title="Favourite"><Heart className="size-3 fill-current" /></span>}
      {p.selection.review && <span className="size-5 rounded-full bg-warning text-white flex items-center justify-center" title="Worth a check"><TriangleAlert className="size-3" /></span>}
      {p.selection.decision === 'keep' && <span className={cx('size-5 rounded-full text-white flex items-center justify-center', p.selection.auto ? 'bg-success' : 'bg-primary')} title={p.selection.reason}><Check className="size-3" /></span>}
      {p.selection.decision === 'reject' && <span className={cx('size-5 rounded-full text-white flex items-center justify-center', p.selection.auto ? 'bg-black/60' : 'bg-primary')} title={p.selection.reason}><X className="size-3" /></span>}
    </span>
  )
}

/** A photo in the grid: click selects it, a second click (or double-click, Space, or the open button) shows it large. */
function Tile({ p, projectId, active, style, onClick, onOpen }: { p: ReviewPhoto; projectId: number; active: boolean; style: React.CSSProperties; onClick: () => void; onOpen: () => void }) {
  return (
    <div style={style} className="group">
    <button onClick={onClick} onDoubleClick={onOpen} title={`${p.filename}\n${p.selection.reason}\nClick again to open`}
      className={cx('relative size-full rounded-thumb overflow-hidden bg-bg border-2', active ? 'border-primary ring-2 ring-primary/30' : 'border-transparent')}>
      {p.hasThumb ? <img loading="lazy" src={thumbUrl(projectId, p.imageId)} alt={p.filename} className={cx('size-full object-cover', p.selection.decision === 'reject' && 'opacity-40')} /> : <span className="text-[11px] text-muted">{p.filename}</span>}
      <Mark p={p} />
      {(p.rating > 0 || p.color) && <span className="absolute bottom-1 right-1 flex items-center gap-1 px-1 rounded bg-black/60 text-[#f5c518]"><Stars rating={p.rating} /><ColorDot color={p.color} /></span>}
      {p.groupSize > 1 && <span className="absolute bottom-1 left-1 text-[9px] px-1.5 rounded bg-black/60 text-white flex items-center gap-1" title={`One of ${p.groupSize} grouped shots`}><Columns2 className="size-2.5" />{p.groupSize}{p.score != null && ` · ${p.score}`}</span>}
    </button>
    <button aria-label={`Open ${p.filename}`} title="Open large, with zoom (Space)" onClick={onOpen}
      className={cx('absolute top-1.5 left-1.5 size-7 rounded-full bg-black/60 text-white items-center justify-center hover:bg-primary', active ? 'flex' : 'hidden group-hover:flex')}>
      <Maximize2 className="size-3.5" />
    </button>
    </div>
  )
}

function Big({ p, projectId, label, zoom, onZoom, keys }: { p: ReviewPhoto; projectId: number; label: string | null; zoom: ZoomView; onZoom: (v: ZoomView) => void; keys: boolean }) {
  return (
    <figure className="flex-1 min-w-0 flex flex-col items-center justify-center gap-2 m-0">
      <div className="relative flex-1 min-h-0 w-full">
        {/* Thumbnail first, then the original (JPEG/PNG/WebP) once it has loaded. Click, scroll or Z to zoom. */}
        <ZoomImage {...photoSources(projectId, p.imageId, p.filename, p.hasThumb)} alt={p.filename}
          naturalWidth={p.width} view={zoom} onView={onZoom} keys={keys} />
      </div>
      <figcaption className="text-[12px] text-white/80 text-center">
        {label && <strong className="mr-2">{label}</strong>}{p.filename}<Stars rating={p.rating} className="ml-2 text-[#f5c518] align-middle" /><ColorDot color={p.color} className="ml-1.5 align-middle" />{!photoSources(projectId, p.imageId, p.filename, p.hasThumb).fullSrc && ' · HEIC/TIFF: preview from the thumbnail'}<Mark p={p} inline />
        <span className="block text-white/60">{p.selection.reason}</span>
      </figcaption>
    </figure>
  )
}
