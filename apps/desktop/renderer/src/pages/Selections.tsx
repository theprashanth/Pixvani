import { Ban, Check, Copy, Crown, Eye, ImageIcon, Layers, Lock, RefreshCw, RotateCcw, Sparkles, SquareCheckBig, TriangleAlert, Undo2, X } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import type { DuplicateGroup, DuplicateSummary, GroupKind, SimilaritySensitivity } from '@shared/types'
import { Header } from '../components/Header'
import { Button, Card, EmptyState } from '../components/ui'
import { useApp } from '../stores/app'
import { api, call } from '../services/api'
import { cx, formatBytes, formatCount } from '../lib/format'
import { isRunning, thumbUrl } from '../lib/progress'

type Filter = GroupKind | 'review' | 'dismissed'
const KIND_LABEL: Record<GroupKind, string> = { exact: 'Exact duplicates', identical: 'Visually identical', similar: 'Similar shots' }
const KIND_HELP: Record<GroupKind, string> = {
  exact: 'Byte-for-byte identical files (same SHA-256). One copy is kept.',
  identical: 'Same picture saved differently (re-encoded, resized or metadata changed). The highest-resolution copy is kept.',
  similar: 'Repeated shots of what looks like the same setup, based on overall image appearance. Preliminary: face-aware grouping (Phase 4) and quality-based best-photo selection (Phases 5–6) refine these.'
}
const PAGE = 30

export function Selections() {
  const { projects, pageParams, progress, navigate, toast } = useApp()
  const reviewable = projects.filter((p) => p.status === 'in_review' || p.status === 'ready_to_export' || p.status === 'completed')
  const [projectId, setProjectId] = useState<number | null>(pageParams.projectId ?? reviewable[0]?.id ?? null)
  const [filter, setFilter] = useState<Filter>('review')
  const [summary, setSummary] = useState<DuplicateSummary | null>(null)
  const [groups, setGroups] = useState<DuplicateGroup[]>([])
  const [more, setMore] = useState(false)
  const [focus, setFocus] = useState<{ group: DuplicateGroup; imageId: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [lastAction, setLastAction] = useState<{ label: string; undo: () => Promise<unknown> } | null>(null)
  const prefs = useApp((s) => s.prefs)
  const updatePrefs = useApp((s) => s.updatePrefs)
  const locked = isRunning(progress) && progress?.projectId === projectId

  const load = useCallback(async (append = false) => {
    if (!projectId) return
    const px = api()
    const kind = filter === 'dismissed' ? undefined : filter
    const offset = append ? groups.length : 0
    const [s, g] = await Promise.all([call(px.groups.summary(projectId)), call(px.groups.list(projectId, { kind, offset, limit: PAGE }))])
    const list = filter === 'dismissed' ? [] : g
    setSummary(s)
    setGroups(append ? [...groups, ...list] : list)
    setMore(g.length === PAGE)
  }, [projectId, filter, groups])

  useEffect(() => { void load(false).catch((e) => toast('error', e.message)) }, [projectId, filter]) // eslint-disable-line react-hooks/exhaustive-deps
  // Open on "Needs review" only when something needs review; otherwise on the first category with groups.
  const [autoPicked, setAutoPicked] = useState(false)
  useEffect(() => {
    if (!summary || autoPicked) return
    setAutoPicked(true)
    if (summary.needsReview > 0) return
    const first = (['exact', 'identical', 'similar'] as const).find((k) => summary[k].groups > 0)
    if (first) setFilter(first)
  }, [summary, autoPicked])

  const apply = async (label: string, fn: () => Promise<DuplicateGroup | true>, undo?: () => Promise<unknown>) => {
    setBusy(true)
    try {
      const updated = await fn()
      if (updated !== true) setGroups((gs) => gs.map((g) => (g.id === updated.id ? updated : g)))
      setSummary(await call(api().groups.summary(projectId!)))
      setLastAction(undo ? { label, undo } : null)
      if (updated === true) await load(false)
    } catch (e) { toast('error', (e as Error).message) } finally { setBusy(false) }
  }

  if (reviewable.length === 0 || !projectId) {
    return (
      <div className="animate-page">
        <Header title="Selections" subtitle="Review duplicates and repeated shots" />
        <Card className="p-6"><EmptyState icon={<SquareCheckBig />} title="Nothing to review yet"
          body="After a project's photos are scanned and analysed for duplicates, the groups appear here for review."
          action={projects.length ? <Button onClick={() => navigate('processing')}>Go to AI Processing</Button> : <Button onClick={() => navigate('new-project')}>Create First Project</Button>} /></Card>
      </div>
    )
  }

  const px = api()
  const counts: { key: Filter; label: string; icon: ReactNode; n: number | undefined; sub?: string }[] = [
    { key: 'review', label: 'Needs review', icon: <TriangleAlert />, n: summary?.needsReview },
    { key: 'exact', label: 'Exact duplicates', icon: <Copy />, n: summary?.exact.groups, sub: summary ? `${formatCount(summary.exact.photos)} photos` : undefined },
    { key: 'identical', label: 'Visually identical', icon: <Layers />, n: summary?.identical.groups, sub: summary ? `${formatCount(summary.identical.photos)} photos` : undefined },
    { key: 'similar', label: 'Similar shots', icon: <Sparkles />, n: summary?.similar.groups, sub: summary ? `${formatCount(summary.similar.photos)} photos` : undefined }
  ]

  return (
    <div className="animate-page pb-8">
      <Header title="Selections" subtitle="Review duplicates and repeated shots — nothing is deleted, ever" />

      <div className="grid grid-cols-[240px_minmax(0,1fr)] 2xl:grid-cols-[240px_minmax(0,1fr)_320px] gap-6 items-start">
        {/* Left panel */}
        <div className="flex flex-col gap-4 sticky top-4">
          <Card className="p-4">
            <label className="text-[12px] text-fg-2">Project</label>
            <select className="mt-1 w-full h-10 px-2 rounded-btn border border-line bg-card text-[14px] font-semibold" value={projectId} onChange={(e) => { setProjectId(Number(e.target.value)); setFocus(null); setFilter('review'); setAutoPicked(false) }}>
              {reviewable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <div className="mt-3 text-[12px] text-fg-2 space-y-0.5">
              <div>Unique photos: <strong className="text-fg">{formatCount(summary?.unique)}</strong></div>
              {summary && summary.fingerprintPending > 0 && <div className="text-warning">{formatCount(summary.fingerprintPending)} not yet fingerprinted</div>}
            </div>
          </Card>
          <Card className="p-2">
            {counts.map((c) => (
              <button key={c.key} onClick={() => setFilter(c.key)} className={cx('w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left', filter === c.key ? 'bg-primary-soft text-primary' : 'hover:bg-bg')}>
                <span className="[&>svg]:size-4">{c.icon}</span>
                <span className="flex-1"><span className="block text-[13px] font-medium">{c.label}</span>{c.sub && <span className="block text-[11px] text-muted">{c.sub}</span>}</span>
                <span className="text-[13px] font-semibold">{formatCount(c.n)}</span>
              </button>
            ))}
          </Card>
          <Card className="p-4">
            <label className="text-[12px] text-fg-2">Similar-shot sensitivity</label>
            <select className="mt-1 w-full h-10 px-2 rounded-btn border border-line bg-card text-[13px]" value={prefs?.similaritySensitivity ?? 'balanced'}
              onChange={(e) => void updatePrefs({ similaritySensitivity: e.target.value as SimilaritySensitivity })}>
              <option value="conservative">Conservative (fewer, tighter groups)</option>
              <option value="balanced">Balanced</option>
              <option value="aggressive">Aggressive (more grouping)</option>
            </select>
            <Button size="sm" variant="secondary" className="w-full mt-2" icon={<RefreshCw className="size-4" />} disabled={locked || busy}
              onClick={() => void apply('Re-run grouping', async () => { await call(px.groups.regroup(projectId)); return true as const })}>Re-run grouping</Button>
            <p className="text-[11px] text-muted mt-2">Groups you edited are kept as they are.</p>
          </Card>
        </div>

        {/* Centre */}
        <div className="flex flex-col gap-4 min-w-0">
          {locked && <Card className="p-3 text-[13px] text-warning flex gap-2"><TriangleAlert className="size-4" />This project is processing. Editing is available when it finishes.</Card>}
          {lastAction && (
            <Card className="px-4 py-2.5 flex items-center gap-3 text-[13px]">
              <Check className="size-4 text-success" /><span className="flex-1">{lastAction.label}</span>
              <button className="flex items-center gap-1 text-primary font-medium" onClick={() => { const u = lastAction; setLastAction(null); void apply('Undone', async () => { await u.undo(); return true as const }) }}><Undo2 className="size-4" />Undo</button>
            </Card>
          )}
          {filter !== 'review' && filter !== 'dismissed' && <p className="text-[13px] text-fg-2">{KIND_HELP[filter]}</p>}
          {groups.length === 0 ? (
            <Card className="p-6"><EmptyState icon={<Check />} title={filter === 'review' ? 'No groups need review' : 'No groups here'}
              body={filter === 'review' ? 'Every group was identified with high confidence or has been reviewed.' : 'Pixvani did not find any groups of this kind.'} /></Card>
          ) : groups.map((g) => (
            <GroupCard key={g.id} g={g} projectId={projectId} disabled={locked || busy} focusId={focus?.group.id === g.id ? focus.imageId : null}
              onFocus={(imageId) => setFocus({ group: g, imageId })}
              onKeep={(imageId) => { const prev = g.representativeId; void apply('Kept photo changed', () => call(px.groups.setRepresentative(g.id, imageId)), prev ? () => call(px.groups.setRepresentative(g.id, prev)) : undefined) }}
              onRemove={(imageId) => void apply('Photo removed from group', () => call(px.groups.removeMember(g.id, imageId)))}
              onConfirm={() => void apply('Group confirmed', () => call(px.groups.confirm(g.id)))}
              onDismiss={() => void apply('Marked as not duplicates — all photos kept as unique', () => call(px.groups.dismiss(g.id, true)), () => call(px.groups.dismiss(g.id, false)))}
              onReset={() => void apply('Your edits were reset; the next grouping run may regroup these photos', async () => { await call(px.groups.reset(g.id)); return true as const })} />
          ))}
          {more && <Button variant="secondary" onClick={() => void load(true)}>Load more groups</Button>}
        </div>

        {/* Right panel */}
        <div className="hidden 2xl:block sticky top-4">
          <Card className="p-4">
            {focus ? <PhotoDetails group={focus.group} imageId={focus.imageId} projectId={projectId} /> : (
              <div className="text-center py-10 text-[13px] text-muted"><Eye className="size-6 mx-auto mb-2" />Select a photo to see its details.</div>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}

function GroupCard({ g, projectId, disabled, focusId, onFocus, onKeep, onRemove, onConfirm, onDismiss, onReset }: {
  g: DuplicateGroup; projectId: number; disabled: boolean; focusId: number | null; onFocus: (id: number) => void
  onKeep: (id: number) => void; onRemove: (id: number) => void; onConfirm: () => void; onDismiss: () => void; onReset: () => void
}) {
  const rep = g.members.find((m) => m.imageId === g.representativeId) ?? g.members[0]
  const totalBytes = g.members.reduce((t, m) => t + m.sizeBytes, 0)
  const keepWord = g.kind === 'similar' ? 'Preview pick' : 'Kept copy'
  return (
    <Card className={cx('p-4', g.dismissed && 'opacity-60')}>
      <div className="flex items-center gap-3 mb-3 flex-wrap">
        <h3 className="text-[15px] font-semibold">Group {String(g.id).padStart(3, '0')} — {g.members.length} {KIND_LABEL[g.kind].toLowerCase()}</h3>
        <span className={cx('text-[11px] px-2 py-0.5 rounded-full border', g.confidenceLabel === 'high' ? 'bg-success-bg text-success border-success/20' : g.confidenceLabel === 'medium' ? 'bg-warning-bg text-warning border-warning/20' : 'bg-error-bg text-error border-error/20')}
          title="How sure Pixvani is that these photos belong together. This is not a photo-quality score.">
          Grouping confidence: {g.confidenceLabel} ({Math.round(g.confidence * 100)}%)
        </span>
        {g.manual && <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary-soft text-primary flex items-center gap-1"><Lock className="size-3" />Reviewed by you</span>}
        {g.dismissed && <span className="text-[11px] px-2 py-0.5 rounded-full bg-bg border border-line">Not duplicates</span>}
        <span className="flex-1" />
        <span className="text-[12px] text-muted">{formatBytes(totalBytes)}{g.metrics.timeSpanSec != null && ` · ${Math.round(g.metrics.timeSpanSec)}s apart`}{g.metrics.maxPhashDistance != null && ` · max diff ${g.metrics.maxPhashDistance}/64`}</span>
      </div>
      <div className="flex gap-4">
        <button onClick={() => onFocus(rep.imageId)} className={cx('relative w-[260px] aspect-[4/3] shrink-0 rounded-thumb overflow-hidden bg-bg border-2', focusId === rep.imageId ? 'border-primary' : 'border-transparent')}>
          {rep.hasThumb ? <img src={thumbUrl(projectId, rep.imageId)} alt={rep.filename} className="size-full object-cover" /> : <ImageIcon className="size-8 text-muted m-auto" />}
          <span className="absolute top-2 left-2 text-[11px] px-2 py-0.5 rounded-full bg-black/60 text-white flex items-center gap-1"><Crown className="size-3" />{keepWord}</span>
          <span className="absolute bottom-0 inset-x-0 px-2 py-1 text-[11px] text-white bg-black/50 truncate text-left">{rep.filename}</span>
        </button>
        <div className="flex-1 min-w-0">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2">
            {g.members.filter((m) => m.imageId !== rep.imageId).map((m) => (
              <div key={m.imageId} className={cx('group relative aspect-[4/3] rounded-thumb overflow-hidden bg-bg border-2', focusId === m.imageId ? 'border-primary' : 'border-transparent')}>
                <button className="size-full" onClick={() => onFocus(m.imageId)} title={`${m.relPath}${m.exactOf ? '\nExact copy' : ''}`}>
                  {m.hasThumb ? <img loading="lazy" src={thumbUrl(projectId, m.imageId)} alt={m.filename} className="size-full object-cover" /> : <ImageIcon className="size-5 text-muted m-auto" />}
                </button>
                {m.exactOf && <span className="absolute top-1 left-1 text-[9px] px-1.5 rounded bg-black/60 text-white">COPY</span>}
                {!disabled && !g.dismissed && (
                  <div className="absolute inset-x-0 bottom-0 flex opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    <button onClick={() => onKeep(m.imageId)} className="flex-1 h-6 text-[10px] bg-primary text-white" title={g.kind === 'similar' ? 'Use this as the preview pick' : 'Keep this copy instead'}>Keep</button>
                    <button onClick={() => onRemove(m.imageId)} className="flex-1 h-6 text-[10px] bg-black/70 text-white" title="This photo is different — remove it from the group">Not same</button>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 mt-3">
            {!g.dismissed && !g.manual && <Button size="sm" disabled={disabled} icon={<Check className="size-4" />} onClick={onConfirm}>Looks right</Button>}
            {!g.dismissed && <Button size="sm" variant="secondary" disabled={disabled} icon={<Ban className="size-4" />} onClick={onDismiss}>Not duplicates</Button>}
            {g.manual && <Button size="sm" variant="ghost" disabled={disabled} icon={<RotateCcw className="size-4" />} onClick={onReset}>Reset my edits</Button>}
          </div>
        </div>
      </div>
    </Card>
  )
}

function PhotoDetails({ group, imageId, projectId }: { group: DuplicateGroup; imageId: number; projectId: number }) {
  const m = group.members.find((x) => x.imageId === imageId)
  if (!m) return null
  const isRep = group.representativeId === imageId
  return (
    <div className="text-[13px]">
      <div className="aspect-[4/3] rounded-thumb overflow-hidden bg-bg mb-3">{m.hasThumb ? <img src={thumbUrl(projectId, m.imageId)} alt="" className="size-full object-contain" /> : <X className="m-auto" />}</div>
      <div className="font-semibold break-all" data-selectable>{m.filename}</div>
      <div className="text-muted break-all text-[12px] mb-3" data-selectable>{m.relPath}</div>
      <dl className="grid grid-cols-[110px_1fr] gap-y-1.5">
        <dt className="text-fg-2">Resolution</dt><dd>{m.width && m.height ? `${m.width} × ${m.height}` : '—'}</dd>
        <dt className="text-fg-2">File size</dt><dd>{formatBytes(m.sizeBytes)}</dd>
        <dt className="text-fg-2">Captured</dt><dd>{m.captureTime ? m.captureTime.replace('T', ' ') : 'Unknown'}</dd>
        <dt className="text-fg-2">Group</dt><dd>{KIND_LABEL[group.kind]}</dd>
        <dt className="text-fg-2">Role</dt><dd>{isRep ? (group.kind === 'similar' ? 'Preview pick' : 'Kept copy') : m.exactOf ? 'Exact copy of another member' : 'Alternative'}</dd>
        <dt className="text-fg-2">Visual difference</dt><dd>{m.phashDistance != null ? `${m.phashDistance}/64 from the ${group.kind === 'similar' ? 'preview pick' : 'kept copy'}` : '—'}</dd>
        <dt className="text-fg-2">Quality score</dt><dd className="text-muted">Measured in Phase 5</dd>
      </dl>
    </div>
  )
}
