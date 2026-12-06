import { Ban, Check, ChevronLeft, ChevronRight, Clock, Columns2, Grid3x3, EyeOff, Star, Combine, Copy, Crown, Eye, ImageIcon, Layers, Lock, RefreshCw, RotateCcw, ScanFace, Scissors, Sparkles, SquareCheckBig, WandSparkles, TriangleAlert, Undo2, Users, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { SELECTION_MODES } from '@shared/constants'
import type { KeepSuggestion, SelectionDecision, SelectionMode, SelectionSummary, DuplicateGroup, DuplicateSummary, FaceBox, FaceSummary, GroupKind, Moment, QualityScore, PersonCluster, PersonFace, PersonLabel, PhotoMark, SimilaritySensitivity } from '@shared/types'
import { Header } from '../components/Header'
import { WhoIsWho } from '../components/WhoIsWho'
import { ReviewGrid } from '../components/ReviewGrid'
import { FaceAvatar, FacesGrid, ShotDiffPanel } from '../components/ShotCompare'
import { FIT, ZoomImage, type ZoomView } from '../components/ZoomImage'
import { ColorDot, markForKey, Stars } from '../components/Marks'
import { CameraClocks } from '../components/CameraClocks'
import { SuggestedKeeps } from '../components/SuggestedKeeps'
import { Button, Card, ConfirmDialog, EmptyState, Modal } from '../components/ui'
import { useApp } from '../stores/app'
import { api, call } from '../services/api'
import { cx, formatBytes, formatCount } from '../lib/format'
import { isRunning, photoSources, thumbUrl } from '../lib/progress'

type Filter = GroupKind | 'review' | 'dismissed' | 'moments' | 'photos' | 'suggested'
const KIND_LABEL: Record<GroupKind, string> = { exact: 'Exact duplicates', identical: 'Visually identical', similar: 'Similar shots' }
const KIND_HELP: Record<GroupKind, string> = {
  exact: 'Byte-for-byte identical files (same SHA-256). One copy is kept.',
  identical: 'Same picture saved differently (re-encoded, resized or metadata changed). The highest-resolution copy is kept.',
  similar: 'Repeated shots of the same moment: the same people (matched by face) in the same scene. A new person joining, a different family or a different moment starts a new group. Each photo shows its quality relative to the other shots in its group (100 = best on everything measured; ★ = best). The best shot is kept automatically (Selection mode, left); every choice can be changed.'
}
const PAGE = 30
const LABELS: PersonLabel[] = ['bride', 'groom', 'family', 'friend', 'relative']
type FaceMap = Record<number, FaceBox[]>
/** Face boxes for any number of photos, in IPC-sized chunks (the call takes at most 500 ids). */
async function facesFor(ids: number[]): Promise<FaceMap> {
  const out: FaceMap = {}
  for (let i = 0; i < ids.length; i += 500) Object.assign(out, await call(api().faces.forImages(ids.slice(i, i + 500))))
  return out
}

export function Selections() {
  const { projects, pageParams, progress, navigate, toast } = useApp()
  const reviewable = projects.filter((p) => p.status === 'in_review' || p.status === 'ready_to_export' || p.status === 'completed')
  const [projectId, setProjectId] = useState<number | null>(pageParams.projectId ?? reviewable[0]?.id ?? null)
  const [filter, setFilter] = useState<Filter>('review')
  const [summary, setSummary] = useState<DuplicateSummary | null>(null)
  const [groups, setGroups] = useState<DuplicateGroup[]>([])
  const [more, setMore] = useState(false)
  const [focus, setFocus] = useState<{ group: DuplicateGroup; imageId: number } | null>(null)
  const [viewer, setViewer] = useState<{ groupId: number; imageId: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [lastAction, setLastAction] = useState<{ label: string; undo: () => Promise<unknown> } | null>(null)
  const [faces, setFaces] = useState<FaceMap>({})
  const [faceSummary, setFaceSummary] = useState<FaceSummary | null>(null)
  const [people, setPeople] = useState<PersonCluster[]>([])
  const [person, setPerson] = useState<PersonCluster | null>(null)
  /** All photos narrowed to one person (cluster id). */
  const [photoPerson, setPhotoPerson] = useState<number | null>(null)
  useEffect(() => setPhotoPerson(null), [projectId])
  const [showSmall, setShowSmall] = useState(false)
  // Only people seen at least once clearly (front-facing, sharp, big enough) are listed; the rest are blurred, turned or
  // far away and cannot be recognised. Labelled people always show.
  const shownPeople = people.filter((p) => showSmall || p.label || p.clear)
  const hiddenPeople = people.length - shownPeople.length
  const groupsRef = useRef<DuplicateGroup[]>([])
  groupsRef.current = groups
  /** Labels change the scores (the bride and groom count 3×), and scores are computed live: re-read the selection
   *  summary and the groups on screen, in place, so the list and scroll position stay. */
  const recheck = async () => {
    if (!projectId) return
    const px = api()
    void call(px.selection.summary(projectId)).then(setSel).catch(() => undefined)
    const shown = groupsRef.current
    const fresh = await Promise.all(shown.map((g) => call(px.groups.get(g.id)).catch(() => null)))
    const byId = new Map(fresh.filter((g): g is DuplicateGroup => !!g).map((g) => [g.id, g]))
    setGroups((gs) => gs.map((g) => byId.get(g.id) ?? g))
  }
  const labelPerson = async (p: PersonCluster, l: PersonLabel | null) => {
    try {
      await call(api().faces.setLabel(p.id, l))
      const up = (x: PersonCluster) => (x.id === p.id ? { ...x, label: l, labelSource: 'user' as const } : x)
      setPeople((ps) => ps.map(up)); setPerson((cur) => (cur ? up(cur) : cur))
      void recheck()
    } catch (err) { toast('error', (err as Error).message) }
  }
  const [showFaces, setShowFaces] = useState(true)
  const [mergeSel, setMergeSel] = useState<number[]>([])
  const [clearFaces, setClearFaces] = useState(false)
  const [moments, setMoments] = useState<Moment[]>([])
  /** "Keep this too" suggestions (learned from the user's choices); null while loading. */
  const [sugg, setSugg] = useState<{ items: KeepSuggestion[]; examples: number } | null>(null)
  /** Suggestions are recomputed (~0.7 s on the main process: they learn from every project) only when the page opens,
   * the project or the view changes. Not after each keep / leave out, which froze the app on every key press; nor while
   * answering them (each answer retrains, so shots near the line would come and go under the user's hand). */
  const loadSuggestions = () => { if (projectId) void call(api().selection.suggestions(projectId)).then(setSugg).catch(() => undefined) }
  /** Bumped when a camera clock changes: the photo grid reloads in the new order. */
  const [clockRev, setClockRev] = useState(0)
  const [sel, setSel] = useState<SelectionSummary | null>(null)
  const prefs = useApp((s) => s.prefs)
  const updatePrefs = useApp((s) => s.updatePrefs)
  const locked = isRunning(progress) && progress?.projectId === projectId

  const load = useCallback(async (append = false) => {
    if (!projectId) return
    const px = api()
    if (filter === 'suggested') {
      setSummary(await call(px.groups.summary(projectId))); setGroups([]); setMore(false)
      void call(px.selection.summary(projectId)).then(setSel).catch(() => undefined)
      return
    }
    if (filter === 'photos') {
      setSummary(await call(px.groups.summary(projectId))); setGroups([]); setMore(false)
      void call(px.selection.summary(projectId)).then(setSel).catch(() => undefined)
      void call(px.faces.people(projectId)).then(setPeople).catch(() => undefined)
      return
    }
    if (filter === 'moments') {
      const offset = append ? moments.length : 0
      const [s, ms] = await Promise.all([call(px.groups.summary(projectId)), call(px.moments.list(projectId, { offset, limit: PAGE }))])
      setSummary(s); setGroups([])
      setMoments(append ? [...moments, ...ms] : ms)
      setMore(ms.length === PAGE)
      return
    }
    void call(px.selection.summary(projectId)).then(setSel).catch(() => undefined)
    const kind = filter === 'dismissed' ? undefined : filter
    const offset = append ? groups.length : 0
    const [s, g] = await Promise.all([call(px.groups.summary(projectId)), call(px.groups.list(projectId, { kind, offset, limit: PAGE }))])
    const list = filter === 'dismissed' ? [] : g
    setSummary(s)
    setGroups(append ? [...groups, ...list] : list)
    setMore(g.length === PAGE)
    const ids = list.flatMap((x) => x.members.filter((m) => m.faceCount).map((m) => m.imageId))
    const [fm, fs, pp] = await Promise.all([facesFor(ids), call(px.faces.summary(projectId)), call(px.faces.people(projectId))])
    setFaces((f) => (append ? { ...f, ...fm } : fm))
    setFaceSummary(fs)
    setPeople(pp)
  }, [projectId, filter, groups, moments])

  useEffect(() => { void load(false).catch((e) => toast('error', e.message)) }, [projectId, filter]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadSuggestions() }, [projectId, filter]) // eslint-disable-line react-hooks/exhaustive-deps
  // Open on "To check" only when something needs a look; otherwise on the first category with groups.
  const [autoPicked, setAutoPicked] = useState(false)
  useEffect(() => {
    if (!summary || !sel || autoPicked) return
    setAutoPicked(true)
    if (sel.groupsToCheck > 0) return
    const first = (['exact', 'identical', 'similar'] as const).find((k) => summary[k].groups > 0)
    if (first) setFilter(first)
  }, [summary, sel, autoPicked])

  const apply = async (label: string, fn: () => Promise<DuplicateGroup | true>, undo?: () => Promise<unknown>) => {
    setBusy(true)
    try {
      const updated = await fn()
      if (updated !== true) setGroups((gs) => gs.map((g) => (g.id === updated.id ? updated : g)))
      setSummary(await call(api().groups.summary(projectId!)))
      setSel(await call(api().selection.summary(projectId!)))
      setLastAction(undo ? { label, undo } : null)
      if (updated === true) await load(false)
      else {
        const ids = updated.members.filter((m) => m.faceCount).map((m) => m.imageId)
        if (ids.length) { const fm = await facesFor(ids); setFaces((f) => ({ ...f, ...fm })) }
      }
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
  const decide = (m: { imageId: number; filename: string; selection?: SelectionDecision | null }, d: 'keep' | 'reject' | null) => {
    const prev = m.selection && !m.selection.auto ? (m.selection.decision as 'keep' | 'reject') : null
    // Refresh only the photo's group, so loaded pages and an open viewer stay where they are.
    const gid = groups.find((g) => g.members.some((x) => x.imageId === m.imageId))?.id
    const refreshed = async () => (gid != null ? (await call(px.groups.get(gid))) ?? (true as const) : (true as const))
    void apply(d === 'keep' ? `${m.filename} kept` : d === 'reject' ? `${m.filename} left out` : `${m.filename} back to the automatic choice`,
      async () => { await call(px.selection.set(m.imageId, d)); return refreshed() }, async () => { await call(px.selection.set(m.imageId, prev)); return refreshed() })
  }
  /** Stars / colour label from the viewer: shown at once, saved in the background (no toast: marks are quick and frequent). */
  const mark = (m: { imageId: number }, mk: Partial<PhotoMark>) => {
    setGroups((gs) => gs.map((g) => (g.members.some((x) => x.imageId === m.imageId) ? { ...g, members: g.members.map((x) => (x.imageId === m.imageId ? { ...x, ...mk } : x)) } : g)))
    void call(px.selection.setMark(m.imageId, mk)).catch((e) => toast('error', (e as Error).message))
  }
  /** Answers to suggestions: shown at once, saved, and undoable (Undo takes the answers back). */
  const answer = (items: KeepSuggestion[], a: 'keep' | 'no', bulk = false) => {
    if (!items.length) return
    const ids = new Set(items.map((x) => x.imageId))
    setSugg((s) => (s ? { ...s, items: s.items.filter((x) => !ids.has(x.imageId)) } : s))
    const n = items.length
    void apply(a === 'keep' ? (n === 1 ? `${items[0].filename} kept` : `${n} suggested shots kept`) : `${items[0].filename}: not suggested again`,
      async () => { await call(px.selection.answerSuggestions(items.map((x) => ({ imageId: x.imageId, answer: a })), bulk)); return true as const },
      async () => { await call(px.selection.answerSuggestions(items.map((x) => ({ imageId: x.imageId, answer: null })))); loadSuggestions(); return true as const })
  }
  /** "Keep all": every shot of the group is kept as the user's choice; undo puts the earlier choices back. */
  const keepAll = (g: DuplicateGroup) => {
    const prev = g.members.map((m) => ({ imageId: m.imageId, decision: m.selection && !m.selection.auto ? (m.selection.decision as 'keep' | 'reject') : null }))
    void apply(`All ${g.members.length} shots kept`,
      async () => {
        // A choice for every shot already checks the group; not confirming it keeps Undo exact.
        await call(px.selection.setMany(g.members.map((m) => ({ imageId: m.imageId, decision: 'keep' as const }))))
        return (await call(px.groups.get(g.id))) ?? (true as const)
      },
      async () => { await call(px.selection.setMany(prev)); return (await call(px.groups.get(g.id))) ?? (true as const) })
  }
  /** Enter in the viewer: keep this shot and the ones the user already kept (P), leave out the rest (which checks the
   *  group) and open the next group. A shot kept by hand is never left out by Enter. */
  const acceptPick = (g: DuplicateGroup, imageId: number) => {
    const mine = (m: DuplicateGroup['members'][number]) => m.selection && !m.selection.auto && m.selection.decision === 'keep'
    const items = g.members.map((m) => ({ imageId: m.imageId, decision: (m.imageId === imageId || mine(m) ? 'keep' : 'reject') as 'keep' | 'reject' }))
    const prev = g.members.map((m) => ({ imageId: m.imageId, decision: m.selection && !m.selection.auto ? (m.selection.decision as 'keep' | 'reject') : null }))
    const name = g.members.find((m) => m.imageId === imageId)?.filename ?? 'Shot'
    const kept = items.filter((i) => i.decision === 'keep').length, out = items.length - kept
    void apply(kept > 1 ? `${kept} shots kept, ${out} left out` : `${name} kept, ${out} other shot${out === 1 ? '' : 's'} left out`,
      async () => {
        await call(px.selection.setMany(items))
        return (await call(px.groups.get(g.id))) ?? (true as const)
      },
      async () => {
        await call(px.selection.setMany(prev))
        return (await call(px.groups.get(g.id))) ?? (true as const)
      })
    const i = groups.findIndex((x) => x.id === g.id)
    const next = groups.slice(i + 1).find((x) => !x.dismissed)
    if (next) {
      const lead = next.members.filter((m) => m.selection?.decision === 'keep').sort((a, b) => (b.quality?.score ?? 0) - (a.quality?.score ?? 0))[0]
        ?? next.members.find((m) => m.imageId === next.representativeId) ?? next.members[0]
      setViewer({ groupId: next.id, imageId: lead.imageId }); setFocus({ group: next, imageId: lead.imageId })
    } else {
      setViewer(null)
      toast('success', more ? 'Last loaded group done. Load more groups to carry on.' : 'That was the last group.')
    }
  }
  const focusGroup = focus ? groups.find((g) => g.id === focus.group.id) ?? focus.group : null
  const counts: { key: Filter; label: string; icon: ReactNode; n: number | undefined; sub?: string }[] = [
    { key: 'photos', label: 'All photos', icon: <ImageIcon />, n: sel?.total, sub: 'Review & cull with the keyboard' },
    { key: 'review', label: 'To check', icon: <TriangleAlert />, n: sel?.groupsToCheck, sub: 'Uncertain grouping or unreadable eyes' },
    { key: 'suggested', label: 'Suggested keeps', icon: <WandSparkles />, n: sugg?.items.length, sub: 'Learned from your choices' },
    { key: 'exact', label: 'Exact duplicates', icon: <Copy />, n: summary?.exact.groups, sub: summary ? `${formatCount(summary.exact.photos)} photos` : undefined },
    { key: 'identical', label: 'Visually identical', icon: <Layers />, n: summary?.identical.groups, sub: summary ? `${formatCount(summary.identical.photos)} photos` : undefined },
    { key: 'similar', label: 'Similar shots', icon: <Sparkles />, n: summary?.similar.groups, sub: summary ? `${formatCount(summary.similar.photos)} photos` : undefined },
    { key: 'moments', label: 'Moments', icon: <Clock />, n: summary?.moments, sub: 'Ritual steps & scenes' }
  ]

  return (
    <div className="animate-page pb-8">
      <Header title="Selections" subtitle="Review duplicates and repeated shots — nothing is deleted, ever" />

      <div className="grid grid-cols-[240px_minmax(0,1fr)] 2xl:grid-cols-[240px_minmax(0,1fr)_320px] gap-6 items-start">
        {/* Left panel */}
        <div className="flex flex-col gap-4 sticky top-4 max-h-[calc(100vh-2rem)] overflow-y-auto overscroll-contain pr-1 -mr-1" data-testid="side-menu">
          <Card className="p-4">
            <label htmlFor="sel-project" className="text-[12px] text-fg-2">Project</label>
            <select id="sel-project" className="mt-1 w-full h-10 px-2 rounded-btn border border-line bg-card text-[14px] font-semibold" value={projectId} onChange={(e) => { setProjectId(Number(e.target.value)); setFocus(null); setFilter('review'); setAutoPicked(false) }}>
              {reviewable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <div className="mt-3 text-[12px] text-fg-2 space-y-0.5">
              <div>Unique photos: <strong className="text-fg">{formatCount(summary?.unique)}</strong></div>
              {summary && summary.fingerprintPending > 0 && <div className="text-warning">{formatCount(summary.fingerprintPending)} not yet fingerprinted</div>}
            </div>
          </Card>
          <Card className="p-4" data-testid="selection">
            <label htmlFor="sel-mode" className="text-[12px] text-fg-2">Selection mode</label>
            <select id="sel-mode" className="mt-1 w-full h-10 px-2 rounded-btn border border-line bg-card text-[13px]" value={sel?.mode ?? 'strict'} disabled={locked || busy}
              title={SELECTION_MODES.find((m) => m.id === sel?.mode)?.description}
              onChange={(e) => void apply('Selection mode changed', async () => { setSel(await call(px.selection.setMode(projectId, e.target.value as SelectionMode))); return true as const })}>
              {SELECTION_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
            <p className="text-[11px] text-muted mt-1">{SELECTION_MODES.find((m) => m.id === sel?.mode)?.description}</p>
            {sel && <div className="mt-2 text-[12px] text-fg-2 space-y-0.5">
              <div>Keeping <strong className="text-fg">{formatCount(sel.keep)}</strong> of {formatCount(sel.total)} photos</div>
              {sel.reject > 0 && <div>{formatCount(sel.reject)} left out (nothing is deleted)</div>}
              {sel.undecided > 0 && <div className="text-warning">{formatCount(sel.undecided)} waiting for your choice</div>}
              {sel.review > 0 && <div className="text-warning">{formatCount(sel.review)} worth a check</div>}
              {sel.overrides > 0 && <div className="flex items-center gap-2">{formatCount(sel.overrides)} chosen by you
                <button className="text-[11px] underline text-muted hover:text-fg" disabled={locked || busy} onClick={() => void apply('Your choices were cleared', async () => { await call(px.selection.reset(projectId)); return true as const })}>Clear</button></div>}
            </div>}
            {sel && sel.keep > 0 && <Button size="sm" className="w-full mt-3" disabled={locked} onClick={() => navigate('reports', { projectId })}>Export {formatCount(sel.keep)} photos…</Button>}
          </Card>
          <Card className="p-2">
            {/* Duplicate kinds with nothing in them (a straight camera import has no copies) are not listed. */}
            {counts.filter((c) => !(c.n === 0 && (c.key === 'exact' || c.key === 'identical' || c.key === 'suggested') && filter !== c.key)).map((c) => (
              <button key={c.key} onClick={() => setFilter(c.key)} className={cx('w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left', filter === c.key ? 'bg-primary-soft text-primary' : 'hover:bg-bg')}>
                <span className="[&>svg]:size-4">{c.icon}</span>
                <span className="flex-1"><span className="block text-[13px] font-medium">{c.label}</span>{c.sub && <span className="block text-[11px] text-muted">{c.sub}</span>}</span>
                <span className="text-[13px] font-semibold">{formatCount(c.n)}</span>
              </button>
            ))}
          </Card>
          <Card className="p-4">
            <label htmlFor="sel-sensitivity" className="text-[12px] text-fg-2">Similar-shot sensitivity</label>
            <select id="sel-sensitivity" className="mt-1 w-full h-10 px-2 rounded-btn border border-line bg-card text-[13px]" value={prefs?.similaritySensitivity ?? 'balanced'}
              onChange={(e) => void updatePrefs({ similaritySensitivity: e.target.value as SimilaritySensitivity })}>
              <option value="conservative">Conservative (fewer, tighter groups)</option>
              <option value="balanced">Balanced</option>
              <option value="aggressive">Aggressive (more grouping)</option>
            </select>
            <Button size="sm" variant="secondary" className="w-full mt-2" icon={<RefreshCw className="size-4" />} disabled={locked || busy}
              onClick={() => void apply('Re-run grouping', async () => { await call(px.groups.regroup(projectId)); return true as const })}>Re-run grouping</Button>
            <p className="text-[11px] text-muted mt-2">Groups you edited are kept as they are.</p>
          </Card>
          <CameraClocks projectId={projectId} locked={locked || busy} onChanged={() => { setClockRev((n) => n + 1); setPhotoPerson(null); /* regrouping renumbers people */ void load(false).catch((e) => toast('error', e.message)) }} />
          <Card className="p-4" data-testid="people">
            <div className="flex items-center gap-2 text-[13px] font-semibold"><Users className="size-4" />People</div>
            {faceSummary && faceSummary.analysed === 0 ? (
              <p className="text-[12px] text-muted mt-2">No face analysis yet. Install the AI models in Settings, then process this project again.</p>
            ) : faceSummary && (
              <>
                <p className="text-[12px] text-fg-2 mt-1">{formatCount(faceSummary.faces)} faces in {formatCount(faceSummary.analysed)} photos · {formatCount(shownPeople.length)} people{hiddenPeople > 0 && !showSmall ? ' seen clearly' : ''}{faceSummary.pending > 0 && <span className="text-warning"> · {formatCount(faceSummary.pending)} not analysed</span>}</p>
                {hiddenPeople > 0 && <label className="flex items-center gap-1.5 text-[11px] text-muted mt-1" title="People never seen clearly (always blurred, turned away or far off): hard to recognise">
                  <input type="checkbox" checked={showSmall} onChange={(e) => setShowSmall(e.target.checked)} />Show {formatCount(hiddenPeople)} more, never seen clearly</label>}
                <div className="mt-2 grid grid-cols-[repeat(4,minmax(0,1fr))] gap-1.5 max-h-[220px] overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable]">
                  {shownPeople.map((p) => (
                    <div key={p.id} className="min-w-0 flex flex-col items-center gap-0.5" title={`Seen in ${p.photoCount} photo(s)${p.labelSource === 'reference' ? ' · matched to your reference photos' : ''}`}>
                      <button aria-label="See this person larger" onClick={() => setPerson(p)} className="rounded-full hover:ring-2 hover:ring-primary focus-visible:ring-2 focus-visible:ring-primary outline-none">
                        <PersonAvatar projectId={projectId} p={p} size={40} />
                      </button>
                      <select aria-label="Optional label" className={cx('w-full text-[9px] bg-transparent text-center', p.labelSource === 'reference' ? 'text-primary' : 'text-fg-2')} value={p.label ?? ''} disabled={locked}
                        onChange={(e) => void labelPerson(p, (e.target.value || null) as PersonLabel | null)}>
                        <option value="">{p.photoCount}×</option>
                        {LABELS.map((l) => <option key={l} value={l}>{l}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
              </>
            )}
            <div className="text-[12px] font-semibold mt-3 mb-1">Who's who</div>
            <p className="text-[11px] text-muted mb-1.5">Reference photos label matching people (blue). Your own labels always win.</p>
            <WhoIsWho projectId={projectId} people={people} disabled={locked}
              renderPerson={(p) => <button aria-label="See this person larger" onClick={() => setPerson(p)} className="rounded-full outline-none hover:ring-2 hover:ring-primary"><PersonAvatar projectId={projectId} p={p} size={40} /></button>} onChanged={() => { void call(px.faces.people(projectId)).then(setPeople).catch(() => undefined); void recheck() }} />
            <label className="flex items-center gap-2 text-[12px] mt-3"><input type="checkbox" checked={showFaces} onChange={(e) => setShowFaces(e.target.checked)} />Show face boxes</label>
            <button className="text-[11px] text-muted hover:text-error mt-2 underline" disabled={locked} onClick={() => setClearFaces(true)}>Clear facial data for this project</button>
          </Card>
        </div>

        {/* Centre */}
        <div className="flex flex-col gap-4 min-w-0">
          {locked && <Card className="p-3 text-[13px] text-warning flex gap-2"><TriangleAlert className="size-4" />This project is processing. Editing is available when it finishes.</Card>}
          {sel && !locked && <NextStep sel={sel} suggested={sugg?.items.length ?? 0} onSuggested={() => setFilter('suggested')} onCheck={() => setFilter('review')} onExport={() => navigate('reports', { projectId })} />}
          {lastAction && (
            <Card className="px-4 py-2.5 flex items-center gap-3 text-[13px]">
              <Check className="size-4 text-success" /><span className="flex-1">{lastAction.label}</span>
              <button className="flex items-center gap-1 text-primary font-medium" onClick={() => { const u = lastAction; setLastAction(null); void apply('Undone', async () => { const r = await u.undo(); return r && typeof r === 'object' && 'members' in r ? (r as DuplicateGroup) : (true as const) }) }}><Undo2 className="size-4" />Undo</button>
            </Card>
          )}
          {filter === 'moments' && <p className="text-[13px] text-fg-2">Photos of one scene taken without a long pause, such as one ritual step. Each moment holds its shot groups: a new person or family near the couple is a separate group, so every set of people keeps its own best shot.</p>}
          {filter === 'review' && sel?.groupsToCheck !== 0 && <p className="text-[13px] text-fg-2">Groups that need your eye: the grouping is uncertain (every shot is kept until you choose), or the eyes in the pick could not be read. Close calls are not listed: shots within a point of each other are equally good. Open a group, pick the shot you want and press <kbd className="px-1.5 rounded border border-line bg-bg font-mono text-[12px]">Enter</kbd>: it is kept, the other shots are left out (nothing is deleted) and the next group opens. To keep several, press <kbd className="px-1.5 rounded border border-line bg-bg font-mono text-[12px]">P</kbd> on each first; Enter never leaves out a shot you kept.</p>}
          {filter !== 'review' && filter !== 'dismissed' && filter !== 'moments' && filter !== 'photos' && filter !== 'suggested' && <p className="text-[13px] text-fg-2">{KIND_HELP[filter]}</p>}
          {mergeSel.length > 0 && (
            <Card className="px-4 py-2.5 flex items-center gap-3 text-[13px] sticky top-2 z-10">
              <Combine className="size-4 text-primary" /><span className="flex-1">{mergeSel.length} group(s) selected</span>
              <Button size="sm" variant="ghost" onClick={() => setMergeSel([])}>Clear</Button>
              <Button size="sm" disabled={mergeSel.length < 2 || locked || busy} onClick={() => { const ids = mergeSel; setMergeSel([]); void apply('Groups merged', async () => { await call(px.groups.merge(ids)); return true as const }) }}>Merge into one group</Button>
            </Card>
          )}
          {filter === 'suggested' ? <SuggestedKeeps projectId={projectId} items={sugg?.items ?? null} examples={sugg?.examples ?? 0} locked={locked || busy}
              onAnswer={(sg, a) => answer([sg], a)} onKeepAll={() => answer(sugg?.items ?? [], 'keep', true)} />
          : filter === 'photos' ? <ReviewGrid key={`${projectId}:${clockRev}`} projectId={projectId} locked={locked}
            people={shownPeople.some((p) => p.id === photoPerson) || photoPerson == null ? shownPeople : [...shownPeople, ...people.filter((p) => p.id === photoPerson)]}
            person={photoPerson} onPerson={setPhotoPerson} renderAvatar={(p, size) => <PersonAvatar projectId={projectId} p={p} size={size} />} onChanged={() => void call(px.selection.summary(projectId)).then(setSel).catch(() => undefined)} />
          : filter === 'moments' ? (moments.length === 0 ? <Card className="p-6"><EmptyState icon={<Clock />} title="No moments yet" body="Moments appear after grouping runs on photos with capture times." /></Card>
            : moments.map((m) => <MomentCard key={m.id} m={m} projectId={projectId} />))
          : groups.length === 0 ? (
            filter === 'review' ? null : <Card className="p-6"><EmptyState icon={<Check />} title="No groups here" body="Pixvani did not find any groups of this kind." /></Card>
          ) : groups.map((g) => (
            <GroupCard key={g.id} g={g} projectId={projectId} disabled={locked || busy} focusId={focus?.group.id === g.id ? focus.imageId : null}
              faces={showFaces ? faces : {}} selected={mergeSel.includes(g.id)} onSelect={(on) => setMergeSel((s) => (on ? [...s, g.id] : s.filter((x) => x !== g.id)))}
              onSplit={(ids) => void apply('Photos moved to a new group', async () => { await call(px.groups.split(g.id, ids)); return true as const })}
              onOpen={(imageId) => { setFocus({ group: g, imageId }); setViewer({ groupId: g.id, imageId }) }}
              onDecide={decide}
              onRemove={(imageId) => void apply('Photo removed from group', () => call(px.groups.removeMember(g.id, imageId)))}
              onConfirm={() => void apply('Group confirmed', () => call(px.groups.confirm(g.id)))}
              onKeepAll={() => keepAll(g)}
              onDismiss={() => void apply('Marked as not duplicates — all photos kept as unique', () => call(px.groups.dismiss(g.id, true)), () => call(px.groups.dismiss(g.id, false)))}
              onReset={() => void apply('Your edits were reset; the next grouping run may regroup these photos', async () => { await call(px.groups.reset(g.id)); return true as const })} />
          ))}
          {more && <Button variant="secondary" onClick={() => void load(true)}>{filter === 'moments' ? 'Load more moments' : 'Load more groups'}</Button>}
        </div>

        {/* Right panel */}
        <div className="hidden 2xl:block sticky top-4 max-h-[calc(100vh-2rem)] overflow-y-auto overscroll-contain">
          <Card className="p-4">
            {focus ? <PhotoDetails group={focusGroup!} onDecide={locked || busy ? undefined : decide} imageId={focus.imageId} projectId={projectId} faces={showFaces ? faces[focus.imageId] ?? [] : []} /> : (
              <div className="text-center py-10 text-[13px] text-muted"><Eye className="size-6 mx-auto mb-2" />Select a photo to see its details.</div>
            )}
          </Card>
        </div>
      </div>
      {person && <PersonView projectId={projectId} person={person} locked={locked} onClose={() => setPerson(null)} onLabel={(l) => void labelPerson(person, l)}
        onAllPhotos={() => { setPhotoPerson(person.id); setFilter('photos'); setPerson(null) }} />}
      <ConfirmDialog open={clearFaces} onClose={() => setClearFaces(false)} title="Clear facial data for this project?" confirmLabel="Clear facial data" danger
        body={<p className="text-[14px]">Permanently deletes the detected faces, face and scene embeddings and person clusters (with your labels) of this project. Photos, groups and your review decisions are kept.</p>}
        onConfirm={async () => { try { const r = await call(px.faces.clear(projectId)); toast('success', `Deleted ${formatCount(r.deleted)} face record(s).`); await load(false) } catch (e) { toast('error', (e as Error).message) } }} />
      {viewer && (() => {
        const vg = groups.find((g) => g.id === viewer.groupId)
        return vg && <GroupViewer g={vg} projectId={projectId} imageId={viewer.imageId} faces={faces} onDecide={locked || busy ? undefined : decide} onAccept={locked || busy ? undefined : (id) => acceptPick(vg, id)} onMark={locked ? undefined : mark}
          onMove={(imageId) => { setViewer({ groupId: vg.id, imageId }); setFocus({ group: vg, imageId }) }} onClose={() => setViewer(null)} />
      })()}
    </div>
  )
}

type Member = DuplicateGroup['members'][number]

/**
 * Full-screen viewer for one group: the original (JPEG/PNG/WebP; RAW and HEIC from the thumbnail), every shot of the
 * group in a strip, side-by-side compare (with the kept shot or the previous shot) with what separates the two,
 * a faces grid (every shot's main faces in rows) for large group photos, and Keep / Leave out.
 * Keys: ← → move · P keep · X leave out · A automatic · C compare · V compare with kept/previous · F faces grid · Z / + / − zoom · 1–5 stars, 0 none · 6–9 colour · Esc close.
 */
function GroupViewer({ g, projectId, imageId, faces, onDecide, onAccept, onMark, onMove, onClose }: {
  g: DuplicateGroup; projectId: number; imageId: number; faces: FaceMap; onDecide?: (m: Member, d: 'keep' | 'reject' | null) => void
  onMark?: (m: Member, mark: Partial<PhotoMark>) => void
  onAccept?: (imageId: number) => void; onMove: (id: number) => void; onClose: () => void
}) {
  const [compare, setCompare] = useState(false)
  const [vsPrev, setVsPrev] = useState(false)
  const [grid, setGrid] = useState(false)
  // One zoom for the viewer: it stays while moving between shots of the group and is shared by both sides of compare,
  // so the same eyes can be checked shot after shot.
  const [zoom, setZoom] = useState<ZoomView>(FIT)
  useEffect(() => setZoom(FIT), [g.id])
  const n = g.members.length
  const idx = Math.max(0, g.members.findIndex((m) => m.imageId === imageId))
  const cur = g.members[idx]
  const lead = g.members.filter((m) => m.selection?.decision === 'keep').sort((a, b) => (b.quality?.score ?? 0) - (a.quality?.score ?? 0))[0]
    ?? g.members.find((m) => m.imageId === g.representativeId) ?? g.members[0]
  const prev = g.members[(idx - 1 + n) % n]
  // Beside the kept shot by default; beside the previous shot when asked, or when this is the kept shot.
  const useVsPrev = vsPrev || lead.imageId === cur.imageId
  const other = compare && n > 1 ? (useVsPrev ? prev : lead) : null
  const otherLabel = other ? (useVsPrev ? 'Previous shot' : 'Kept shot') : ''
  const keys = useRef({ cur, onDecide, onAccept, onMark, onMove, onClose, idx })
  keys.current = { cur, onDecide, onAccept, onMark, onMove, onClose, idx }
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const k = keys.current, n = g.members.length
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const key = e.key.toLowerCase()
      if (key === 'escape') k.onClose()
      else if (key === 'arrowright' || key === 'arrowdown') k.onMove(g.members[(k.idx + 1) % n].imageId)
      else if (key === 'arrowleft' || key === 'arrowup') k.onMove(g.members[(k.idx - 1 + n) % n].imageId)
      else if (key === 'c') { setGrid(false); setCompare((c) => !c) }
      else if (key === 'v') { setGrid(false); setCompare(true); setVsPrev((v) => !v) }
      else if (key === 'f') setGrid((v) => !v)
      else if (key === 'enter' && k.onAccept && g.members.length > 1) k.onAccept(k.cur.imageId)
      else if (k.onDecide && key === 'p') k.onDecide(k.cur, 'keep')
      else if (k.onDecide && key === 'x') k.onDecide(k.cur, 'reject')
      else if (k.onDecide && key === 'a') k.onDecide(k.cur, null)
      else if (k.onMark && markForKey(key, { rating: k.cur.rating ?? 0, color: k.cur.color ?? null })) k.onMark(k.cur, markForKey(key, { rating: k.cur.rating ?? 0, color: k.cur.color ?? null })!)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [g])
  const d = cur.selection
  return (
    <div className="fixed inset-0 z-50 bg-black flex flex-col" role="dialog" aria-label={`Group ${g.id} preview`} data-testid="group-viewer">
      <div className="flex items-center gap-3 px-4 py-2 text-white/90 text-[13px]">
        <strong>Group {String(g.id).padStart(3, '0')}</strong><span className="text-white/60">Photo {idx + 1} of {g.members.length}</span>
        <span className="flex-1" />
        {compare && !grid && n > 1 && <Button size="sm" variant="secondary" onClick={() => setVsPrev((v) => !v)} disabled={lead.imageId === cur.imageId}
          title="Switch between the kept shot and the previous shot (V)">Against: {useVsPrev ? 'previous shot' : 'kept shot'}</Button>}
        <Button size="sm" variant={compare && !grid ? 'primary' : 'secondary'} icon={<Columns2 className="size-4" />} onClick={() => { setGrid(false); setCompare((c) => !c) }} title="Show beside another shot with what differs (C)">Compare</Button>
        <Button size="sm" variant={grid ? 'primary' : 'secondary'} icon={<Grid3x3 className="size-4" />} onClick={() => setGrid((v) => !v)} title="Every shot's faces side by side (F)">Faces</Button>
        <button onClick={onClose} className="size-9 rounded-full hover:bg-white/10 flex items-center justify-center" aria-label="Close preview (Esc)"><X className="size-5" /></button>
      </div>
      {grid ? <FacesGrid members={g.members} faces={faces} projectId={projectId} currentId={cur.imageId} onDecide={onDecide}
        onPick={(id) => { onMove(id); setGrid(false) }} /> : <>
      <div className="relative flex-1 min-h-0 flex gap-2 px-4">
        {(other && useVsPrev ? [other, cur] : [cur, ...(other ? [other] : [])]).map((m) => <ViewerPhoto key={m.imageId} m={m} projectId={projectId} label={other ? (m === cur ? 'This shot' : otherLabel) : null} zoom={zoom} onZoom={setZoom} keys={m === cur} />)}
        {g.members.length > 1 && <>
          <button onClick={() => onMove(g.members[(idx - 1 + g.members.length) % g.members.length].imageId)} aria-label="Previous photo" className="absolute left-6 top-1/2 -translate-y-1/2 size-11 rounded-full bg-black/50 hover:bg-black/70 text-white flex items-center justify-center"><ChevronLeft className="size-6" /></button>
          <button onClick={() => onMove(g.members[(idx + 1) % g.members.length].imageId)} aria-label="Next photo" className="absolute right-6 top-1/2 -translate-y-1/2 size-11 rounded-full bg-black/50 hover:bg-black/70 text-white flex items-center justify-center"><ChevronRight className="size-6" /></button>
        </>}
      </div>
      {other && (useVsPrev
        ? <ShotDiffPanel left={other} right={cur} leftLabel={otherLabel} rightLabel="This shot" />
        : <ShotDiffPanel left={cur} right={other} leftLabel="This shot" rightLabel={otherLabel} />)}
      </>}
      <div className="px-4 pt-3 pb-2 flex items-center gap-3 flex-wrap text-white/90 text-[13px]">
        <strong>{cur.filename}</strong>
        <Stars rating={cur.rating ?? 0} className="text-[#f5c518]" /><ColorDot color={cur.color} />
        {cur.quality && <QualityChip q={cur.quality} />}
        {d && <span className={cx('text-[12px] px-2 py-0.5 rounded-full', d.decision === 'keep' ? 'bg-success text-white' : d.decision === 'reject' ? 'bg-white/15' : 'bg-warning text-white')}>
          {d.decision === 'keep' ? 'Kept' : d.decision === 'reject' ? 'Left out' : 'Your choice'}{!d.auto && ' · by you'}</span>}
        {d && <span className="text-white/60 text-[12px] min-w-0 truncate">{d.reason}</span>}
        <span className="flex-1" />
        {onDecide && d && <>
          {d.decision !== 'keep' && <Button size="sm" icon={<Check className="size-4" />} onClick={() => onDecide(cur, 'keep')}>Keep (P)</Button>}
          {d.decision !== 'reject' && <Button size="sm" variant="secondary" icon={<X className="size-4" />} onClick={() => onDecide(cur, 'reject')}>Leave out (X)</Button>}
          {!d.auto && <Button size="sm" variant="ghost" onClick={() => onDecide(cur, null)}>Automatic (A)</Button>}
        </>}
        {onAccept && n > 1 && <Button size="sm" icon={<Check className="size-4" />} onClick={() => onAccept(cur.imageId)}
          title="Keep this shot (and any you kept with P), leave out the other shots of this group (nothing is deleted) and open the next group">Keep this · next group (Enter)</Button>}
      </div>
      <div className="flex gap-2 px-4 pb-3 overflow-x-auto">
        {g.members.map((m) => (
          <button key={m.imageId} onClick={() => onMove(m.imageId)} aria-label={m.filename} aria-current={m.imageId === cur.imageId}
            className={cx('relative h-16 aspect-[4/3] shrink-0 rounded-md overflow-hidden border-2', m.imageId === cur.imageId ? 'border-primary' : 'border-transparent opacity-70 hover:opacity-100')}>
            {m.hasThumb ? <img src={thumbUrl(projectId, m.imageId)} alt="" className={cx('size-full object-cover', m.selection?.decision === 'reject' && 'opacity-45')} /> : <ImageIcon className="size-4 text-white/50 m-auto" />}
            {m.selection?.decision === 'keep' && <span className="absolute bottom-0.5 right-0.5 size-4 rounded-full bg-success text-white flex items-center justify-center"><Check className="size-3" /></span>}
            {m.quality && <span className="absolute top-0.5 left-0.5 text-[9px] px-1 rounded bg-black/60 text-white">{m.quality.score}</span>}
          </button>
        ))}
      </div>
      <p className="text-center text-[11px] text-white/50 pb-3">← → next photo · Enter keep this (and your P picks), next group · P keep · X leave out · A automatic · C compare · V kept/previous · F faces · 1–5 stars · 6–9 colour · click, scroll or Z zoom · Esc close. Nothing is deleted.</p>
    </div>
  )
}

function ViewerPhoto({ m, projectId, label, zoom, onZoom, keys }: { m: Member; projectId: number; label: string | null; zoom: ZoomView; onZoom: (v: ZoomView) => void; keys: boolean }) {
  const previewable = !!photoSources(projectId, m.imageId, m.filename, m.hasThumb).fullSrc
  return (
    <figure className="flex-1 min-w-0 flex flex-col items-center justify-center gap-1 m-0">
      <div className="relative flex-1 min-h-0 w-full">
        {/* Thumbnail at once, then the full-resolution original once it has loaded. Click, scroll or Z to zoom. */}
        <ZoomImage {...photoSources(projectId, m.imageId, m.filename, m.hasThumb)} alt={m.filename}
          naturalWidth={m.width} view={zoom} onView={onZoom} keys={keys} />
      </div>
      {(label || !previewable) && <figcaption className="text-[12px] text-white/70">{label && <strong className="mr-2 text-white">{label}</strong>}{label && m.filename}{!previewable && ' · HEIC/TIFF: preview from the thumbnail'}</figcaption>}
    </figure>
  )
}

/** A photo with face boxes drawn over it. The frame takes the photo's own aspect ratio so boxes line up. */
function FaceFrame({ projectId, m, faces, className }: { projectId: number; m: DuplicateGroup['members'][number]; faces: FaceBox[]; className?: string }) {
  const ratio = m.width && m.height ? m.width / m.height : 4 / 3
  return (
    <div className={cx('relative max-w-full max-h-full', className)} style={{ aspectRatio: ratio }}>
      {m.hasThumb ? <img src={thumbUrl(projectId, m.imageId)} alt={m.filename} className="absolute inset-0 size-full object-fill" /> : <ImageIcon className="size-8 text-muted m-auto" />}
      {faces.map((f) => (
        <span key={f.id} data-face className={cx('absolute border-[1.5px] rounded-sm pointer-events-none', f.label ? 'border-primary' : f.clusterId ? 'border-white/90' : 'border-white/50 border-dashed')}
          style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%`, boxShadow: '0 0 0 1px rgba(0,0,0,.35)' }}>
          {f.label && <span className="absolute -top-4 left-0 text-[9px] px-1 rounded bg-primary text-white capitalize whitespace-nowrap">{f.label}</span>}
        </span>
      ))}
    </div>
  )
}

/**
 * What to do now: check the groups Pixvani is unsure about, then copy the kept photos (Exports). Always on top of
 * Selections, so the way forward is never a guess.
 */
function NextStep({ sel, suggested, onSuggested, onCheck, onExport }: { sel: SelectionSummary; suggested: number; onSuggested: () => void; onCheck: () => void; onExport: () => void }) {
  const left = sel.groupsToCheck
  return (
    <Card className={cx('px-4 py-3 flex items-center gap-3 text-[13px]', !left && 'border-primary/40 bg-primary/5')} data-testid="next-step">
      {left ? <TriangleAlert className="size-5 text-warning shrink-0" /> : <Check className="size-5 text-primary shrink-0" />}
      <div className="flex-1 min-w-0">
        {left ? (
          <>
            <div className="font-semibold">Step 1 of 2 · {formatCount(left)} group{left === 1 ? '' : 's'} left to check</div>
            <div className="text-[12px] text-fg-2">In each group keep the shots you want (open a shot: P keep, X leave out, Enter keeps it, plus any you kept with P, and leaves out the rest), or press Looks right or Keep all. A group is done once you choose in it.</div>
          </>
        ) : (
          <>
            <div className="font-semibold">All groups checked · {formatCount(sel.keep)} photos kept, {formatCount(sel.reject)} left out</div>
            <div className="text-[12px] text-fg-2">Step 2 of 2: copy the kept photos to your destination folder. Originals stay where they are; nothing is deleted. You can still change any choice in All photos first.{suggested > 0 && ` Before you do: ${formatCount(suggested)} left-out shot${suggested === 1 ? ' looks' : 's look'} like ones you usually keep (Suggested keeps).`}</div>
          </>
        )}
      </div>
      {left ? (
        <>
          <Button size="sm" onClick={onCheck}>Check them</Button>
          <Button size="sm" variant="ghost" onClick={onExport}>Skip to export</Button>
        </>
      ) : <>{suggested > 0 && <Button size="sm" variant="secondary" onClick={onSuggested}>See {formatCount(suggested)} suggested</Button>}<Button size="sm" icon={<ChevronRight className="size-4" />} onClick={onExport}>Export {formatCount(sel.keep)} photos</Button></>}
    </Card>
  )
}

/**
 * "Who is this?": one person larger. The clearest photo of them with their face marked, and their other clear faces
 * underneath (click one to show that photo). The label can be set here too.
 */
function PersonView({ projectId, person, locked, onClose, onLabel, onAllPhotos }: {
  projectId: number; person: PersonCluster; locked: boolean; onClose: () => void; onLabel: (l: PersonLabel | null) => void; onAllPhotos: () => void
}) {
  const toast = useApp((s) => s.toast)
  const [faces, setFaces] = useState<PersonFace[] | null>(null)
  const [at, setAt] = useState(0)
  useEffect(() => {
    let live = true
    setFaces(null); setAt(0)
    call(api().faces.ofPerson(person.id, 24)).then((f) => { if (live) setFaces(f) }).catch((e) => { if (live) { setFaces([]); toast('error', (e as Error).message) } })
    return () => { live = false }
  }, [person.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const f = faces?.[at]
  // Opens zoomed onto the face (about a third of the frame), so the person is easy to recognise; click to see the whole photo.
  const [zoom, setZoom] = useState<ZoomView>(FIT)
  useEffect(() => { if (f) setZoom({ z: Math.max(1, Math.min(6, 0.33 / Math.max(f.w, f.h))), cx: f.x + f.w / 2, cy: f.y + f.h / 2 }) }, [f?.imageId]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal open onClose={onClose} width={760} title={person.label ? `${person.label[0].toUpperCase()}${person.label.slice(1)}` : 'Who is this?'}>
      <div className="flex items-center gap-3 text-[12px] mb-2">
        <span>Seen in {formatCount(person.photoCount)} photo{person.photoCount === 1 ? '' : 's'}{person.labelSource === 'reference' ? ' · matched to your reference photos' : ''}</span>
        <Button size="sm" variant="secondary" icon={<ImageIcon className="size-4" />} onClick={onAllPhotos}>Show all their photos</Button>
        <label className="ml-auto flex items-center gap-1.5">Label
          <select aria-label="Label for this person" className="h-7 px-2 rounded border border-line bg-card text-fg" value={person.label ?? ''} disabled={locked}
            onChange={(e) => onLabel((e.target.value || null) as PersonLabel | null)}>
            <option value="">none</option>
            {LABELS.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
      </div>
      <div className="h-[48vh] rounded-lg bg-black/90 flex items-center justify-center overflow-hidden">
        {!faces ? <span className="size-5 rounded-full border-2 border-white/70 border-t-transparent animate-spin" />
          : !f ? <span className="text-white/70 text-[12px]">No faces to show.</span>
          : (
            <ZoomImage key={f.imageId} {...photoSources(projectId, f.imageId, f.fileName, true)} alt={f.fileName} view={zoom} onView={setZoom} keys>
              <div className="absolute border-2 border-primary rounded" style={{ left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` }} />
            </ZoomImage>
          )}
      </div>
      {f && <div className="text-[11px] text-muted mt-1 truncate">{f.fileName}</div>}
      {faces && faces.length > 1 && (
        <div className="flex flex-wrap gap-1.5 mt-2" data-testid="person-faces">
          {faces.map((x, i) => (
            <button key={x.imageId} aria-label={`Show ${x.fileName}`} onClick={() => setAt(i)} className={cx('rounded-full outline-none', i === at ? 'ring-2 ring-primary' : 'hover:ring-2 hover:ring-line')}>
              <FaceAvatar projectId={projectId} shot={{ imageId: x.imageId, filename: x.fileName }} face={x} size={44} placeholder={<FaceCrop projectId={projectId} imageId={x.imageId} box={x} />} />
            </button>
          ))}
        </div>
      )}
    </Modal>
  )
}

/** A person's picture: their largest face, cropped from the original (the quick thumbnail crop shows first). */
function PersonAvatar({ projectId, p, size }: { projectId: number; p: PersonCluster; size: number }) {
  if (!p.coverImageId || !p.coverFaceId) return <div className="rounded-full bg-bg" style={{ width: size, height: size }} />
  const thumb = <FaceCrop projectId={projectId} imageId={p.coverImageId} box={p} size={size >= 40 ? 'size-10' : size <= 24 ? 'size-6' : size <= 28 ? 'size-7' : 'size-9'} />
  return <FaceAvatar projectId={projectId} shot={{ imageId: p.coverImageId, filename: p.coverFileName ?? '' }} face={{ id: p.coverFaceId, x: p.x, y: p.y, w: p.w, h: p.h }} size={size} placeholder={thumb} />
}

function FaceCrop({ projectId, imageId, box, size = 'size-11' }: { projectId: number; imageId: number; box: { x: number; y: number; w: number; h: number }; size?: string }) {
  // Scale the thumbnail so the face box fills a small circle.
  const s = 1 / Math.max(box.w, box.h, 0.01)
  return (
    <div className={cx(size, 'rounded-full overflow-hidden bg-bg relative')}>
      <img src={thumbUrl(projectId, imageId)} alt="" className="absolute max-w-none" style={{ width: `${s * 100}%`, height: `${s * 100}%`, left: `${-box.x * s * 100 + (100 - box.w * s * 100) / 2}%`, top: `${-box.y * s * 100 + (100 - box.h * s * 100) / 2}%` }} />
    </div>
  )
}

function GroupCard({ g, projectId, disabled, focusId, faces, selected, onSelect, onSplit, onOpen, onDecide, onRemove, onConfirm, onKeepAll, onDismiss, onReset }: {
  g: DuplicateGroup; projectId: number; disabled: boolean; focusId: number | null; faces: FaceMap; selected: boolean; onSelect: (on: boolean) => void; onSplit: (ids: number[]) => void
  onOpen: (id: number) => void; onDecide: (m: DuplicateGroup['members'][number], d: 'keep' | 'reject' | null) => void; onRemove: (id: number) => void; onConfirm: () => void; onKeepAll: () => void; onDismiss: () => void; onReset: () => void
}) {
  const [splitting, setSplitting] = useState<number[] | null>(null)
  // Lead photo: the best kept shot (Phase 6 selection), else the representative.
  const kept = g.members.filter((m) => m.selection?.decision === 'keep').sort((a, b) => (b.quality?.score ?? 0) - (a.quality?.score ?? 0))
  const rep = kept[0] ?? g.members.find((m) => m.imageId === g.representativeId) ?? g.members[0]
  const totalBytes = g.members.reduce((t, m) => t + m.sizeBytes, 0)
  const keepWord = rep.selection?.decision === 'keep' ? (kept.length > 1 ? `Kept (${kept.length})` : 'Kept') : g.kind === 'similar' ? 'Preview pick' : 'Kept copy'
  return (
    <Card className={cx('p-4', g.dismissed && 'opacity-60')}>
      <div className="flex items-center gap-3 mb-3 flex-wrap">
        {!g.dismissed && <input type="checkbox" aria-label="Select group for merging" checked={selected} disabled={disabled} onChange={(e) => onSelect(e.target.checked)} />}
        <h3 className="text-[15px] font-semibold">Group {String(g.id).padStart(3, '0')} — {g.members.length} {KIND_LABEL[g.kind].toLowerCase()}</h3>
        <span className={cx('text-[11px] px-2 py-0.5 rounded-full border', g.confidenceLabel === 'high' ? 'bg-success-bg text-success border-success/20' : g.confidenceLabel === 'medium' ? 'bg-warning-bg text-warning border-warning/20' : 'bg-error-bg text-error border-error/20')}
          title="How sure Pixvani is that these photos belong together. This is not a photo-quality score.">
          Grouping confidence: {g.confidenceLabel} ({Math.round(g.confidence * 100)}%)
        </span>
        {g.manual && <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary-soft text-primary flex items-center gap-1"><Lock className="size-3" />Reviewed by you</span>}
        {g.dismissed && <span className="text-[11px] px-2 py-0.5 rounded-full bg-bg border border-line">Not duplicates</span>}
        {g.kind === 'similar' && g.metrics.faceAware && !g.metrics.faceUncertain && <span className="text-[11px] px-2 py-0.5 rounded-full bg-success-bg text-success flex items-center gap-1" title="Every photo shows the same people, matched by face"><ScanFace className="size-3" />Same {g.metrics.people ?? ''} {g.metrics.people === 1 ? 'person' : 'people'}</span>}
        {g.kind === 'similar' && g.metrics.faceUncertain && <span className="text-[11px] px-2 py-0.5 rounded-full bg-warning-bg text-warning flex items-center gap-1" title="A face was hidden, turned away or could not be matched in some photos"><ScanFace className="size-3" />Face check uncertain</span>}
        <span className="flex-1" />
        <span className="text-[12px] text-muted">{formatBytes(totalBytes)}{g.metrics.timeSpanSec != null && ` · ${Math.round(g.metrics.timeSpanSec)}s apart`}{g.metrics.maxPhashDistance != null && ` · max diff ${g.metrics.maxPhashDistance}/64`}</span>
      </div>
      <div className="flex gap-4">
        <div className={cx('relative w-[260px] aspect-[4/3] shrink-0 rounded-thumb overflow-hidden bg-bg border-2', focusId === rep.imageId ? 'border-primary' : 'border-transparent')}>
          <button onClick={() => onOpen(rep.imageId)} title={`Open large preview${rep.selection ? `\n${rep.selection.reason}` : ''}`} className="size-full cursor-zoom-in flex items-center justify-center">
            <FaceFrame projectId={projectId} m={rep} faces={faces[rep.imageId] ?? []} className={cx(rep.width && rep.height && rep.width < rep.height ? 'h-full' : 'w-full', rep.selection?.decision === 'reject' && 'opacity-45')} />
          </button>
          <span className="absolute top-2 left-2 text-[11px] px-2 py-0.5 rounded-full bg-black/60 text-white flex items-center gap-1 pointer-events-none"><Crown className="size-3" />{keepWord}{rep.selection && !rep.selection.auto && ' · you'}</span>
          {rep.quality && <QualityChip q={rep.quality} className="absolute top-2 right-2" />}
          {splitting && <input type="checkbox" aria-label="Move to new group" className="absolute top-9 left-2 size-4" checked={splitting.includes(rep.imageId)} onChange={(e) => setSplitting((s) => (e.target.checked ? [...(s ?? []), rep.imageId] : (s ?? []).filter((x) => x !== rep.imageId)))} />}
          {/* The lead photo gets the same choices as every other shot, always visible. */}
          <div className="absolute bottom-0 inset-x-0 flex items-center gap-1 pl-2 pr-1 py-1 bg-black/60 text-white text-[11px]">
            <span className="flex-1 truncate text-left">{rep.filename}</span>
            {!disabled && !g.dismissed && !splitting && <>
              {rep.selection?.decision === 'keep'
                ? <button onClick={() => onDecide(rep, 'reject')} className="h-6 px-2 rounded bg-white/15 hover:bg-white/25" title="Leave this photo out of the selection (nothing is deleted)">Leave out</button>
                : <button onClick={() => onDecide(rep, 'keep')} className="h-6 px-2 rounded bg-primary hover:opacity-90" title="Keep this photo">Keep</button>}
              <button onClick={() => onRemove(rep.imageId)} className="h-6 px-2 rounded bg-white/15 hover:bg-white/25" title="This photo is different — remove it from the group">Not same</button>
            </>}
          </div>
        </div>
        <div className="flex-1 min-w-0">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-2">
            {g.members.filter((m) => m.imageId !== rep.imageId).map((m) => (
              <div key={m.imageId} className={cx('group relative aspect-[4/3] rounded-thumb overflow-hidden bg-bg border-2', focusId === m.imageId ? 'border-primary' : 'border-transparent')}>
                <button className="size-full cursor-zoom-in" onClick={() => onOpen(m.imageId)} title={`Click to open large preview\n${m.relPath}${m.exactOf ? '\nExact copy' : ''}${m.selection ? `\n${m.selection.reason}` : ''}`}>
                  {m.hasThumb ? <img loading="lazy" src={thumbUrl(projectId, m.imageId)} alt={m.filename} className={cx('size-full object-cover', m.selection?.decision === 'reject' && 'opacity-45')} /> : <ImageIcon className="size-5 text-muted m-auto" />}
                </button>
                {m.selection && m.selection.decision !== 'reject' && <span className={cx('absolute bottom-1 right-1 size-4 rounded-full flex items-center justify-center', m.selection.decision === 'keep' ? 'bg-success text-white' : 'bg-warning text-white')} title={m.selection.reason}>{m.selection.decision === 'keep' ? <Check className="size-3" /> : '?'}</span>}
                {m.exactOf && <span className="absolute top-1 left-1 text-[9px] px-1.5 rounded bg-black/60 text-white">COPY</span>}
                {m.quality && <QualityChip q={m.quality} className="absolute top-1 left-1" small />}
                {m.faceCount != null && m.faceCount > 0 && <span className="absolute top-1 right-1 text-[9px] px-1.5 rounded bg-black/60 text-white flex items-center gap-0.5" title={`${m.faceCount} face(s) detected`}><ScanFace className="size-2.5" />{m.faceCount}</span>}
                {splitting && <input type="checkbox" aria-label="Move to new group" className="absolute bottom-1 left-1 size-4" checked={splitting.includes(m.imageId)} onChange={(e) => setSplitting((s) => (e.target.checked ? [...(s ?? []), m.imageId] : (s ?? []).filter((x) => x !== m.imageId)))} />}
                {!disabled && !g.dismissed && !splitting && (
                  <div className="absolute inset-x-0 bottom-0 flex opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    {m.selection?.decision === 'keep'
                      ? <button onClick={() => onDecide(m, 'reject')} className="flex-1 h-6 text-[10px] bg-black/70 text-white" title="Leave this photo out of the selection (nothing is deleted)">Leave out</button>
                      : <button onClick={() => onDecide(m, 'keep')} className="flex-1 h-6 text-[10px] bg-primary text-white" title="Keep this photo as well">Keep</button>}
                    <button onClick={() => onRemove(m.imageId)} className="flex-1 h-6 text-[10px] bg-black/70 text-white" title="This photo is different — remove it from the group">Not same</button>
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2 mt-3">
            {!g.dismissed && !g.manual && <Button size="sm" disabled={disabled} icon={<Check className="size-4" />} onClick={onConfirm}>Looks right</Button>}
            {!g.dismissed && !g.members.every((m) => m.selection?.decision === 'keep' && !m.selection.auto) && (
              <Button size="sm" variant="secondary" disabled={disabled} icon={<SquareCheckBig className="size-4" />} onClick={onKeepAll}
                title="Keep every shot of this group (they stay grouped together)">Keep all</Button>
            )}
            {!g.dismissed && <Button size="sm" variant="secondary" disabled={disabled} icon={<Ban className="size-4" />} onClick={onDismiss}>Not duplicates</Button>}
            {!g.dismissed && g.members.length > 2 && !splitting && <Button size="sm" variant="secondary" disabled={disabled} icon={<Scissors className="size-4" />} onClick={() => setSplitting([])}>Split…</Button>}
            {splitting && <>
              <Button size="sm" disabled={disabled || splitting.length === 0 || splitting.length >= g.members.length} onClick={() => { const ids = splitting; setSplitting(null); onSplit(ids) }}>Move {splitting.length} to a new group</Button>
              <Button size="sm" variant="ghost" onClick={() => setSplitting(null)}>Cancel</Button>
              <span className="text-[12px] text-muted self-center">Tick the photos that belong to a different moment.</span>
            </>}
            {g.manual && <Button size="sm" variant="ghost" disabled={disabled} icon={<RotateCcw className="size-4" />} onClick={onReset}>Reset my edits</Button>}
          </div>
        </div>
      </div>
    </Card>
  )
}

function PhotoDetails({ group, imageId, projectId, faces, onDecide }: { group: DuplicateGroup; imageId: number; projectId: number; faces: FaceBox[]; onDecide?: (m: DuplicateGroup['members'][number], d: 'keep' | 'reject' | null) => void }) {
  const m = group.members.find((x) => x.imageId === imageId)
  if (!m) return null
  const isRep = group.representativeId === imageId
  return (
    <div className="text-[13px]">
      <div className="aspect-[4/3] rounded-thumb overflow-hidden bg-bg mb-3 flex items-center justify-center">{m.hasThumb ? <FaceFrame projectId={projectId} m={m} faces={faces} className={m.width && m.height && m.width < m.height ? 'h-full' : 'w-full'} /> : <X className="m-auto" />}</div>
      <div className="font-semibold break-all" data-selectable>{m.filename}</div>
      <div className="text-muted break-all text-[12px] mb-3" data-selectable>{m.relPath}</div>
      {m.selection && (
        <div className={cx('rounded-xl border p-3 mb-3', m.selection.decision === 'keep' ? 'border-success/30 bg-success-bg' : m.selection.decision === 'reject' ? 'border-line bg-bg' : 'border-warning/30 bg-warning-bg')} data-testid="selection-decision">
          <div className="font-semibold text-[13px]">{m.selection.decision === 'keep' ? 'Kept' : m.selection.decision === 'reject' ? 'Left out' : 'Your choice'}{!m.selection.auto && ' (by you)'}{m.selection.review && <span className="text-warning font-normal"> · worth a check</span>}</div>
          <div className="text-[12px] text-fg-2 mt-0.5">{m.selection.reason}</div>
          {onDecide && <div className="flex gap-2 mt-2">
            {m.selection.decision !== 'keep' && <Button size="sm" onClick={() => onDecide(m, 'keep')}>Keep</Button>}
            {m.selection.decision !== 'reject' && <Button size="sm" variant="secondary" onClick={() => onDecide(m, 'reject')}>Leave out</Button>}
            {!m.selection.auto && <Button size="sm" variant="ghost" onClick={() => onDecide(m, null)}>Automatic</Button>}
          </div>}
        </div>
      )}
      <dl className="grid grid-cols-[110px_1fr] gap-y-1.5">
        <dt className="text-fg-2">Resolution</dt><dd>{m.width && m.height ? `${m.width} × ${m.height}` : '—'}</dd>
        <dt className="text-fg-2">File size</dt><dd>{formatBytes(m.sizeBytes)}</dd>
        <dt className="text-fg-2">Captured</dt><dd>{m.captureTime ? m.captureTime.replace('T', ' ') : 'Unknown'}</dd>
        <dt className="text-fg-2">Group</dt><dd>{KIND_LABEL[group.kind]}</dd>
        <dt className="text-fg-2">Role</dt><dd>{isRep ? (group.kind === 'similar' ? 'Preview pick' : 'Kept copy') : m.exactOf ? 'Exact copy of another member' : 'Alternative'}</dd>
        {m.quality && <><dt className="text-fg-2">Quality in group</dt><dd>{m.quality.score}/100 · #{m.quality.rank} of {group.members.filter((x) => x.quality).length}{m.quality.rank === 1 ? ' (best measured)' : ''}
          <span className="block text-[11px] text-muted">{m.quality.reasons.length ? m.quality.reasons.join(' · ') : 'Nothing worse than the other shots'}</span>
          <span className="block text-[11px] text-muted">Profile: {m.quality.profile === 'couple' ? 'couple (bride & groom count 3×)' : m.quality.profile === 'scene' ? 'venue / scene' : 'people'}</span>
          {m.quality.mainFaces > 0 && <span className="block text-[11px] text-muted">Eyes read on {m.quality.eyesRead} of {m.quality.mainFaces} main {m.quality.mainFaces === 1 ? 'face' : 'faces'} · confidence {m.quality.confidence}</span>}</dd></>}
        <dt className="text-fg-2">Visual difference</dt><dd>{m.phashDistance != null ? `${m.phashDistance}/64 from the ${group.kind === 'similar' ? 'preview pick' : 'kept copy'}` : '—'}</dd>
        <dt className="text-fg-2">Faces</dt><dd>{m.faceCount == null ? <span className="text-muted">Not analysed</span> : `${m.faceCount} detected${faces.some((f) => f.clusterId) ? ` · ${new Set(faces.filter((f) => f.clusterId).map((f) => f.clusterId)).size} recurring` : ''}`}</dd>
      </dl>
    </div>
  )
}

const GROUP_TINTS = ['border-primary', 'border-success', 'border-warning', 'border-error', 'border-fg-2']
const hhmm = (t: string) => t.slice(11, 16)

function MomentCard({ m, projectId }: { m: Moment; projectId: number }) {
  const gids = [...new Set(m.photos.map((p) => p.groupId).filter((g): g is number => g != null))]
  const singles = m.photos.filter((p) => p.groupId == null).length
  return (
    <Card className="p-4">
      <div className="flex items-center gap-2 flex-wrap mb-3">
        <Clock className="size-4 text-primary" />
        <span className="text-[14px] font-semibold">{hhmm(m.startTime)}{m.endTime.slice(0, 16) !== m.startTime.slice(0, 16) ? ` – ${hhmm(m.endTime)}` : ''}</span>
        <span className="text-[12px] text-fg-2">{m.startTime.slice(0, 10)}</span>
        <span className="text-[11px] px-2 py-0.5 rounded-full bg-bg">{m.photoCount} photos</span>
        <span className="text-[11px] px-2 py-0.5 rounded-full bg-bg">{gids.length} shot group(s){singles ? ` · ${singles} single` : ''}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {m.photos.map((p) => {
          const gi = p.groupId == null ? -1 : gids.indexOf(p.groupId)
          return (
            <div key={p.imageId} title={`${p.filename}${p.captureTime ? ' · ' + p.captureTime.slice(11, 19) : ''}${gi >= 0 ? `\nShot group ${gi + 1}${p.isGroupPick ? ' (preview pick)' : ''}` : '\nSingle photo'}`}
              className={cx('relative w-[92px] aspect-[4/3] rounded-md overflow-hidden bg-bg border-2', gi >= 0 ? GROUP_TINTS[gi % GROUP_TINTS.length] : 'border-transparent')}>
              {p.hasThumb ? <img loading="lazy" src={thumbUrl(projectId, p.imageId)} alt={p.filename} className="size-full object-cover" /> : <ImageIcon className="size-4 text-muted m-auto" />}
              {gi >= 0 && <span className="absolute top-0.5 left-0.5 text-[9px] px-1 rounded bg-black/70 text-white flex items-center gap-0.5">{p.isGroupPick && <Crown className="size-2.5" />}{gi + 1}</span>}
            </div>
          )
        })}
      </div>
    </Card>
  )
}

/** Relative quality within the shot group: 100 = best on everything measured. Never a reason to drop a photo on its own. */
function QualityChip({ q, className, small }: { q: QualityScore; className?: string; small?: boolean }) {
  const best = q.rank === 1
  return (
    <span className={cx('rounded-full flex items-center gap-0.5 text-white', small ? 'text-[9px] px-1.5' : 'text-[11px] px-2 py-0.5', best ? 'bg-success' : q.score < 70 ? 'bg-warning' : 'bg-black/60', className)}
      title={`Quality ${q.score}/100, #${q.rank} in this group${q.confidence !== 'high' ? ` (${q.confidence} confidence: eyes read on ${q.eyesRead} of ${q.mainFaces} main faces)` : ''}${q.reasons.length ? '\n' + q.reasons.join('\n') : ''}`}>
      {best && <Star className={small ? 'size-2.5' : 'size-3'} />}{q.score}{q.eyesClosed > 0 && <EyeOff className={small ? 'size-2.5 ml-0.5' : 'size-3 ml-0.5'} />}
    </span>
  )
}
