import { AlertTriangle, Check, ChevronLeft, ChevronRight, CircleCheck, FolderPlus, Loader2, Trash2, Usb, HardDrive } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { DEFAULT_SELECTION_PREFERENCES, EVENT_TYPES, SELECTION_MODES } from '@shared/constants'
import type { DestinationValidation, EventType, FolderScanSummary, SelectionMode, SelectionPreferences } from '@shared/types'
import { Header } from '../components/Header'
import { WhoIsWho, type PendingRefs } from '../components/WhoIsWho'
import { Button, Card, Toggle, inputCls } from '../components/ui'
import { useApp } from '../stores/app'
import { api, call } from '../services/api'
import { cx, formatBytes, formatCount } from '../lib/format'

const STEPS = ['Project details', 'Source folders', 'Destination', 'AI preferences']

interface SourceEntry { path: string; recursive: boolean; scan: FolderScanSummary | null; scanning: boolean; error: string | null }

const PREF_LABELS: Record<keyof SelectionPreferences, string> = {
  removeExactDuplicates: 'Remove exact duplicates', groupSimilar: 'Group similar photographs', groupRepeatedFamily: 'Group repeated family photographs',
  preferOpenEyes: 'Prefer open eyes', preferSharperFaces: 'Prefer sharper faces', avoidMotionBlur: 'Avoid motion blur',
  preferUnobstructedFaces: 'Prefer unobstructed faces', preferBetterLighting: 'Prefer better lighting', preserveCandid: 'Preserve candid moments',
  preserveDifferentPoses: 'Preserve different poses', preserveUnique: 'Preserve unique photographs', flagUncertain: 'Flag uncertain results'
}

export function NewProject() {
  const { prefs, pageParams, volumes, navigate, toast, refreshProjects } = useApp()
  const [step, setStep] = useState(0)
  const [name, setName] = useState('')
  const [eventType, setEventType] = useState<EventType>('Marriage')
  const [eventDate, setEventDate] = useState('')
  const [notes, setNotes] = useState('')
  const [sources, setSources] = useState<SourceEntry[]>([])
  const [dest, setDest] = useState<string | null>(null)
  const [refs, setRefs] = useState<PendingRefs>({})
  const [destCheck, setDestCheck] = useState<DestinationValidation | null>(null)
  const [mode, setMode] = useState<SelectionMode>(prefs?.defaultSelectionMode ?? 'strict')
  const [selPrefs, setSelPrefs] = useState<SelectionPreferences>({ ...DEFAULT_SELECTION_PREFERENCES })
  const [creating, setCreating] = useState(false)

  const scan = async (path: string, recursive: boolean) => {
    setSources((s) => s.map((x) => (x.path === path ? { ...x, scanning: true, error: null } : x)))
    try {
      const r = await call(api().fs.scanFolder(path, recursive))
      setSources((s) => s.map((x) => (x.path === path ? { ...x, scan: r, scanning: false } : x)))
    } catch (e) {
      setSources((s) => s.map((x) => (x.path === path ? { ...x, scanning: false, error: (e as Error).message } : x)))
    }
  }
  const addSource = (path: string) => {
    if (sources.some((s) => s.path === path)) { toast('warning', 'That folder is already added.'); return }
    setSources((s) => [...s, { path, recursive: true, scan: null, scanning: true, error: null }])
    void scan(path, true)
  }
  useEffect(() => { if (pageParams.sourcePath) addSource(pageParams.sourcePath) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const pickSource = async (defaultPath?: string) => {
    try {
      const p = await call(api().fs.pickFolder({ title: 'Select a folder containing your photos', defaultPath: defaultPath ?? prefs?.defaultSourceFolder ?? undefined }))
      if (p) addSource(p)
    } catch (e) { toast('error', (e as Error).message) }
  }
  const pickDest = async () => {
    try {
      const p = await call(api().fs.pickFolder({ title: 'Select or create a destination folder (e.g. Pixvani_Selected)', createDirectory: true, defaultPath: prefs?.defaultDestinationFolder ?? undefined }))
      if (p) setDest(p)
    } catch (e) { toast('error', (e as Error).message) }
  }
  useEffect(() => {
    if (!dest) { setDestCheck(null); return }
    let alive = true
    call(api().fs.validateDestination(dest, sources.map((s) => s.path))).then((v) => alive && setDestCheck(v)).catch((e) => toast('error', (e as Error).message))
    return () => { alive = false }
  }, [dest, sources.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const totals = useMemo(() => sources.reduce((t, s) => ({ count: t.count + (s.scan?.photoCount ?? 0), bytes: t.bytes + (s.scan?.totalBytes ?? 0) }), { count: 0, bytes: 0 }), [sources])
  const needsSpace = destCheck?.freeBytes != null && totals.bytes > destCheck.freeBytes

  const canNext = [
    name.trim().length > 0,
    sources.length > 0 && sources.every((s) => !s.scanning && !s.error) && totals.count > 0,
    !!destCheck && destCheck.problems.length === 0,
    true
  ][step]

  const create = async () => {
    setCreating(true)
    try {
      const p = await call(api().projects.create({
        name: name.trim(), eventType, eventDate: eventDate || null, notes: notes.trim() || null,
        sources: sources.map((s) => ({ path: s.path, recursive: s.recursive })), destinationPath: dest!, selectionMode: mode, preferences: selPrefs
      }))
      await refreshProjects()
      for (const [label, paths] of Object.entries(refs) as [keyof PendingRefs, string[]][]) {
        if (!paths.length) continue
        try {
          const r = await call(api().references.add(p.id, label, paths))
          for (const f of r.failed) toast('warning', `${f.name}: ${f.error}`)
        } catch (e) { toast('warning', `Reference photos were not added: ${(e as Error).message}`) }
      }
      try { await call(api().processing.start(p.id)) } catch (e) { toast('warning', `Project created, but scanning could not start: ${(e as Error).message}`) }
      navigate('processing', { projectId: p.id })
    } catch (e) {
      toast('error', (e as Error).message)
    } finally { setCreating(false) }
  }

  return (
    <div className="animate-page pb-8">
      <Header title="New Project" subtitle="Set up a wedding or event collection for AI selection" />
      <ol className="flex items-center gap-2 mb-6" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s} className="flex items-center gap-2 flex-1">
            <button disabled={i > step} onClick={() => setStep(i)} className={cx('flex items-center gap-2.5 text-[14px] font-medium', i === step ? 'text-primary' : i < step ? 'text-fg' : 'text-muted')}>
              <span className={cx('size-8 rounded-full flex items-center justify-center text-[13px] font-semibold border',
                i < step ? 'bg-primary border-primary text-white' : i === step ? 'border-primary text-primary bg-primary-soft' : 'border-line text-muted')}>
                {i < step ? <Check className="size-4" /> : i + 1}
              </span>
              {s}
            </button>
            {i < STEPS.length - 1 && <div className={cx('flex-1 h-px', i < step ? 'bg-primary' : 'bg-line')} />}
          </li>
        ))}
      </ol>

      <Card className="p-7 max-w-[920px]">
        {step === 0 && (
          <div className="grid grid-cols-2 gap-5">
            <label className="col-span-2"><span className="block text-[13px] font-medium mb-1.5">Project name *</span>
              <input autoFocus className={inputCls} placeholder="e.g. Rahul & Priya – Wedding" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></label>
            <label><span className="block text-[13px] font-medium mb-1.5">Event type</span>
              <select className={inputCls} value={eventType} onChange={(e) => setEventType(e.target.value as EventType)}>
                {EVENT_TYPES.map((t) => <option key={t}>{t}</option>)}
              </select></label>
            <label><span className="block text-[13px] font-medium mb-1.5">Event date <span className="text-muted font-normal">(optional)</span></span>
              <input type="date" className={inputCls} value={eventDate} onChange={(e) => setEventDate(e.target.value)} /></label>
            <label className="col-span-2"><span className="block text-[13px] font-medium mb-1.5">Notes <span className="text-muted font-normal">(optional)</span></span>
              <textarea className={cx(inputCls, 'h-24 py-2.5 resize-none')} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
          </div>
        )}

        {step === 1 && (
          <div>
            <p className="text-[13px] text-fg-2 mb-4">Pick the folder(s) with the original photos. Pixvani only reads them — nothing in these folders is ever modified.</p>
            <div className="flex flex-wrap gap-2 mb-5">
              {volumes.map((v) => (
                <button key={v.mountPath} onClick={() => void pickSource(v.mountPath === '/' ? undefined : v.mountPath)} className="h-10 px-3.5 rounded-btn border border-line text-[13px] flex items-center gap-2 hover:bg-primary-soft hover:border-primary/30">
                  {v.isInternal ? <HardDrive className="size-4 text-primary" /> : <Usb className="size-4 text-primary" />}{v.name}<span className="text-muted">{formatBytes(v.freeBytes)} free</span>
                </button>
              ))}
            </div>
            <ul className="space-y-3 mb-4">
              {sources.map((s) => (
                <li key={s.path} className="rounded-xl border border-line p-4">
                  <div className="flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="text-[14px] font-medium break-all" data-selectable>{s.path}</div>
                      {s.scanning && <div className="text-[12px] text-fg-2 flex items-center gap-1.5 mt-1"><Loader2 className="size-3.5 animate-spin" />Counting photos…</div>}
                      {s.error && <div className="text-[12px] text-error mt-1">{s.error}</div>}
                      {s.scan && !s.scanning && (
                        <div className="text-[12px] text-fg-2 mt-1 flex flex-wrap gap-x-4 gap-y-1">
                          <span><strong className="text-fg">{formatCount(s.scan.photoCount)}</strong> photos</span>
                          <span>{formatBytes(s.scan.totalBytes)}</span>
                          {Object.keys(s.scan.formats).length > 0 && <span>{Object.entries(s.scan.formats).map(([k, n]) => `${k.toUpperCase()} ${formatCount(n)}`).join(' · ')}</span>}
                          {s.scan.unsupportedCount > 0 && <span className="text-warning">{formatCount(s.scan.unsupportedCount)} unsupported files</span>}
                          {s.scan.errors.length > 0 && <span className="text-warning" title={s.scan.errors.join('\n')}>{s.scan.errors.length} unreadable item(s)</span>}
                        </div>
                      )}
                    </div>
                    <button aria-label="Remove folder" onClick={() => setSources((x) => x.filter((y) => y.path !== s.path))} className="p-1.5 rounded-lg text-muted hover:text-error hover:bg-error-bg"><Trash2 className="size-4" /></button>
                  </div>
                  <div className="mt-2"><Toggle checked={s.recursive} label="Include subfolders" onChange={(r) => { setSources((x) => x.map((y) => (y.path === s.path ? { ...y, recursive: r } : y))); void scan(s.path, r) }} /></div>
                </li>
              ))}
            </ul>
            <Button variant="secondary" icon={<FolderPlus className="size-4" />} onClick={() => void pickSource()}>{sources.length ? 'Add another folder' : 'Choose folder…'}</Button>
            {sources.length > 0 && <p className="mt-4 text-[13px] text-fg-2">Total: <strong className="text-fg">{formatCount(totals.count)}</strong> photos · {formatBytes(totals.bytes)}</p>}
            {sources.length > 0 && totals.count === 0 && sources.every((s) => !s.scanning) && <p className="mt-2 text-[13px] text-warning">No supported photos found in the selected folder(s).</p>}
          </div>
        )}

        {step === 2 && (
          <div>
            <p className="text-[13px] text-fg-2 mb-4">Selected originals will be <strong>copied</strong> here. Use a separate folder — we suggest creating one named <code className="px-1 rounded bg-bg">Pixvani_Selected</code>.</p>
            <Button variant="secondary" icon={<FolderPlus className="size-4" />} onClick={() => void pickDest()}>{dest ? 'Change destination…' : 'Choose destination folder…'}</Button>
            {dest && (
              <div className="mt-4 rounded-xl border border-line p-4 text-[13px]">
                <div className="font-medium break-all text-[14px]" data-selectable>{dest}</div>
                {destCheck && (
                  <div className="mt-2 space-y-1">
                    <div className="text-fg-2">Free space: <strong className="text-fg">{formatBytes(destCheck.freeBytes)}</strong> · Writable: {destCheck.writable ? 'Yes' : 'No'}</div>
                    {destCheck.problems.map((p) => <div key={p} className="text-error flex gap-1.5"><AlertTriangle className="size-4 shrink-0" />{p}</div>)}
                    {destCheck.warnings.map((w) => <div key={w} className="text-warning flex gap-1.5"><AlertTriangle className="size-4 shrink-0" />{w}</div>)}
                    {needsSpace && <div className="text-warning flex gap-1.5"><AlertTriangle className="size-4 shrink-0" />Free space is smaller than the full source collection ({formatBytes(totals.bytes)}). This is fine if your final selection is smaller; it will be checked again before export.</div>}
                    {destCheck.problems.length === 0 && <div className="text-success flex gap-1.5"><CircleCheck className="size-4" />Destination looks good.</div>}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {step === 3 && (
          <div>
            <h3 className="text-[15px] font-semibold mb-3">Selection mode</h3>
            <div className="grid grid-cols-2 gap-3 mb-6">
              {SELECTION_MODES.map((m) => (
                <button key={m.id} onClick={() => setMode(m.id)} className={cx('text-left rounded-xl border p-4 transition-colors', mode === m.id ? 'border-primary bg-primary-soft' : 'border-line hover:border-primary/40')}>
                  <div className="flex items-center gap-2 text-[14px] font-semibold">{m.label}{m.id === 'strict' && <span className="text-[11px] font-medium px-1.5 py-0.5 rounded bg-primary text-white">Default</span>}</div>
                  <div className="text-[12px] text-fg-2 mt-1">{m.description}</div>
                </button>
              ))}
            </div>
            <h3 className="text-[15px] font-semibold mb-2">Preferences</h3>
            <div className="grid grid-cols-2 gap-x-6">
              {(Object.keys(PREF_LABELS) as (keyof SelectionPreferences)[]).map((k) => (
                <Toggle key={k} checked={selPrefs[k]} label={PREF_LABELS[k]} onChange={(v) => setSelPrefs((p) => ({ ...p, [k]: v }))} />
              ))}
            </div>
            <h3 className="text-[15px] font-semibold mt-6 mb-1">Who's who <span className="text-[12px] font-normal text-muted">(optional)</span></h3>
            <p className="text-[12px] text-fg-2 mb-2">Add a few clear photos of the bride, groom and close family. Pixvani recognises them in this project, so their eyes and faces count most when picking the best shot. You can also do this later in Selections → People.</p>
            <WhoIsWho pending={refs} onPending={setRefs} />
            <div className="mt-6 rounded-xl bg-bg border border-line p-4 text-[13px] grid grid-cols-2 gap-y-1.5">
              <span className="text-fg-2">Project</span><span className="font-medium">{name} · {eventType}</span>
              <span className="text-fg-2">Photos found</span><span className="font-medium">{formatCount(totals.count)} ({formatBytes(totals.bytes)}) in {sources.length} folder(s)</span>
              <span className="text-fg-2">Destination</span><span className="font-medium break-all">{dest}</span>
              <span className="text-fg-2">Mode</span><span className="font-medium">{SELECTION_MODES.find((m) => m.id === mode)?.label}</span>
            </div>
            <p className="mt-3 text-[12px] text-muted">Pixvani will now scan the folders: discover every photo, read capture metadata and build thumbnails (stored in Pixvani's app folder, never on your drive). Duplicate detection, grouping and quality analysis are added in the next development phases.</p>
          </div>
        )}

        <div className="flex justify-between mt-8 pt-5 border-t border-line">
          <Button variant="secondary" icon={<ChevronLeft className="size-4" />} onClick={() => (step === 0 ? navigate('dashboard') : setStep(step - 1))}>{step === 0 ? 'Cancel' : 'Back'}</Button>
          {step < 3
            ? <Button disabled={!canNext} onClick={() => setStep(step + 1)}>Continue <ChevronRight className="size-4" /></Button>
            : <Button loading={creating} onClick={() => void create()}>Create Project & Scan Photos</Button>}
        </div>
      </Card>
    </div>
  )
}
