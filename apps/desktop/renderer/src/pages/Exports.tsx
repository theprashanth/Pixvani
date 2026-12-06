import { Download, FileSpreadsheet, FileText, FolderOpen, Pause, Play, TriangleAlert, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import type { ExportOptions, ExportPlan, ExportProgress, ExportRecord } from '@shared/types'
import { Header } from '../components/Header'
import { Button, Card, ConfirmDialog, EmptyState, ProgressBar, Toggle } from '../components/ui'
import { useApp } from '../stores/app'
import { api, call } from '../services/api'
import { cx, formatBytes, formatCount, formatDate } from '../lib/format'
import { changeDestination } from '../lib/destination'

const STATUS: Record<ExportRecord['status'], { label: string; cls: string }> = {
  running: { label: 'Running', cls: 'bg-primary-soft text-primary' }, paused: { label: 'Paused', cls: 'bg-warning-bg text-warning' },
  failed: { label: 'Stopped', cls: 'bg-error-bg text-error' }, done: { label: 'Finished', cls: 'bg-success-bg text-success' }, cancelled: { label: 'Cancelled', cls: 'bg-bg text-fg-2' }
}
const eta = (ms: number | null) => (ms == null ? '' : ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s left` : `${Math.round(ms / 60_000)} min left`)

/** Phase 8: copy the kept originals to the destination (verified, resumable) and open the reports. */
export function Exports() {
  const { projects, pageParams, toast, navigate, refreshProjects } = useApp()
  const reviewable = projects.filter((p) => p.status === 'in_review' || p.status === 'ready_to_export' || p.status === 'completed')
  const [projectId, setProjectId] = useState<number | null>(pageParams.projectId ?? reviewable[0]?.id ?? null)
  const [plan, setPlan] = useState<ExportPlan | null>(null)
  const [history, setHistory] = useState<ExportRecord[]>([])
  const [live, setLive] = useState<ExportProgress | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const [opts, setOpts] = useState<ExportOptions>({ xmpSidecars: true, xmpEmbed: false })
  const px = api()

  const load = useCallback(async () => {
    if (!projectId) return
    const [pl, h, a] = await Promise.all([call(px.exports.plan(projectId, opts.pairs)), call(px.exports.list(projectId)), call(px.exports.active())])
    setPlan(pl); setHistory(h); setLive(a)
  }, [projectId, opts.pairs]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load().catch((e) => toast('error', e.message)) }, [load, toast])
  useEffect(() => px.exports.onProgress((p) => {
    setLive(p)
    if (['done', 'paused', 'failed', 'cancelled', 'disconnected'].includes(p.state)) void load().catch(() => undefined)
  }), [load]) // eslint-disable-line react-hooks/exhaustive-deps

  const go = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); await load() } catch (e) { toast('error', (e as Error).message) } finally { setBusy(false) } }
  const open = (id: number, what: 'folder' | 'html' | 'csv') => void call(px.exports.open(id, what)).catch((e) => toast('error', e.message))

  if (!projectId || reviewable.length === 0) {
    return (
      <div className="animate-page">
        <Header title="Exports & Reports" subtitle="Copy your selection and see what was chosen" />
        <Card className="p-6"><EmptyState icon={<Download />} title="Nothing to export yet" body="Process a project first. Its kept photos can then be copied to the destination folder, with a report of every decision."
          action={<Button onClick={() => navigate(projects.length ? 'processing' : 'new-project')}>{projects.length ? 'Go to AI Processing' : 'Create First Project'}</Button>} /></Card>
      </div>
    )
  }
  const running = live && ['running', 'pausing', 'cancelling'].includes(live.state) ? live : null
  const mine = running?.projectId === projectId ? running : null
  const resumable = plan?.resumable

  return (
    <div className="animate-page pb-8">
      <Header title="Exports & Reports" subtitle="Copies of your kept originals, checked byte for byte — sources are never changed" />
      <div className="grid grid-cols-[minmax(0,1fr)_340px] gap-6 items-start">
        <div className="flex flex-col gap-4">
          <Card className="p-5" data-testid="export-plan">
            <div className="flex items-center gap-3 mb-4">
              <select aria-label="Project" className="h-10 px-2 rounded-btn border border-line bg-card text-[14px] font-semibold" value={projectId} onChange={(e) => setProjectId(Number(e.target.value))}>
                {reviewable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <span className="flex-1" />
              <Button variant="ghost" size="sm" onClick={() => navigate('selections', { projectId })}>Review selection</Button>
            </div>

            {mine ? (
              <div data-testid="export-progress">
                <div className="flex items-baseline gap-2 text-[14px]"><strong>Exporting…</strong>
                  <span className="text-fg-2">{formatCount(mine.copied + mine.skipped + mine.failed)} of {formatCount(mine.total)} photos · {formatBytes(mine.bytesDone)} of {formatBytes(mine.totalBytes)}</span>
                  <span className="flex-1" /><span className="text-[12px] text-muted">{eta(mine.etaMs)}</span></div>
                <ProgressBar className="mt-2" value={mine.totalBytes ? (100 * mine.bytesDone) / mine.totalBytes : 0} />
                <div className="text-[12px] text-muted mt-2 truncate">{mine.state === 'pausing' ? 'Pausing after this photo…' : mine.state === 'cancelling' ? 'Cancelling after this photo…' : mine.currentFile ? `Copying and checking ${mine.currentFile}` : ''}</div>
                {mine.failed > 0 && <div className="text-[12px] text-warning mt-1">{mine.failed} photo(s) could not be copied so far; they are listed in the report.</div>}
                <div className="flex gap-2 mt-4">
                  <Button variant="secondary" size="sm" icon={<Pause className="size-4" />} disabled={mine.state !== 'running'} onClick={() => void go(() => call(px.exports.pause()))}>Pause</Button>
                  <Button variant="ghost" size="sm" icon={<X className="size-4" />} disabled={mine.state !== 'running'} onClick={() => setConfirmCancel(true)}>Cancel</Button>
                </div>
              </div>
            ) : resumable ? (
              <div>
                <div className="flex items-center gap-2 text-[14px] font-semibold"><TriangleAlert className="size-4 text-warning" />An export of this project is unfinished</div>
                <p className="text-[13px] text-fg-2 mt-1">{formatCount(resumable.copied + resumable.skipped)} of {formatCount(resumable.total)} photos copied to <span className="break-all">{resumable.folder}</span>.{resumable.error && ` ${resumable.error}.`} Resuming copies only what is left{resumable.failed ? ` and retries the ${resumable.failed} that failed` : ''}{resumable.xmpSidecars || resumable.xmpEmbed ? `, with the same Lightroom metadata (${[resumable.xmpSidecars && 'RAW sidecars', resumable.xmpEmbed && 'in JPEG copies'].filter(Boolean).join(', ')})` : ''}.</p>
                <div className="flex gap-2 mt-3">
                  <Button icon={<Play className="size-4" />} loading={busy} disabled={!!running} onClick={() => void go(() => call(px.exports.start(projectId, resumable.id)))}>Resume export</Button>
                </div>
              </div>
            ) : plan && (
              <div>
                <div className="text-[22px] font-semibold">{formatCount(plan.count)} photos · {formatBytes(plan.bytes)}</div>
                <p className="text-[13px] text-fg-2 mt-1">The kept originals of this project ({SELECTION_LABEL(plan)}) will be copied into a new folder:</p>
                <div className="mt-2 flex items-center gap-2">
                  <div className="flex-1 text-[13px] font-mono bg-bg rounded-lg px-3 py-2 break-all">{plan.folder}</div>
                  <Button size="sm" variant="secondary" icon={<FolderOpen className="size-4" />} disabled={busy || !!running} data-testid="change-destination"
                    title="Choose another destination folder. Earlier exports stay where they are."
                    onClick={() => { const p = projects.find((x) => x.id === projectId); if (p) void go(async () => { const r = await changeDestination(p); if (r) { await refreshProjects({ stats: false }); toast('success', `Exports now go to ${r.destinationPath}`) } }) }}>Change folder…</Button>
                </div>
                <ul className="text-[12px] text-fg-2 mt-3 space-y-1 list-disc pl-5">
                  <li>Each copy is checked against its original (SHA-256) before it is put in place. Folders inside the source are kept.</li>
                  <li>Nothing is overwritten; a name clash gets a “(2)” suffix. The originals are never changed.</li>
                  <li>A report of every photo (kept or not, and why) is written beside the copies as HTML and CSV.</li>
                  {plan.freeBytes != null && <li>Free space on the destination: {formatBytes(plan.freeBytes)}.</li>}
                </ul>
                {plan.pairs > 0 && (
                  <div className="mt-4 border-t border-line pt-3" data-testid="export-pairs">
                    <div className="text-[13px] font-semibold mb-1">RAW + JPG pairs</div>
                    <p className="text-[12px] text-muted mb-2">{formatCount(plan.pairs)} kept shot{plan.pairs === 1 ? ' was' : 's were'} saved by the camera twice, as a RAW and a JPG. A file kept on its own is always copied.</p>
                    <div className="inline-flex rounded-btn border border-line p-0.5 gap-0.5" role="radiogroup" aria-label="RAW + JPG pairs">
                      {([['both', 'Both files'], ['jpg', 'JPG only'], ['raw', 'RAW only']] as const).map(([k, label]) => (
                        <button key={k} role="radio" aria-checked={(opts.pairs ?? 'both') === k} onClick={() => setOpts((o) => ({ ...o, pairs: k }))}
                          className={cx('h-8 px-3 rounded-[6px] text-[12px]', (opts.pairs ?? 'both') === k ? 'bg-primary text-white' : 'hover:bg-bg')}>{label}</button>
                      ))}
                    </div>
                    <p className="text-[11px] text-muted mt-1.5">{(opts.pairs ?? 'both') === 'both' ? 'The JPG to deliver and the RAW to edit later.' : (opts.pairs === 'jpg' ? 'Smaller; the RAW files stay in your source folder.' : 'For editing in Lightroom; the JPG files stay in your source folder.')}</p>
                  </div>
                )}
                <div className="mt-4 border-t border-line pt-3" data-testid="export-lightroom">
                  <div className="text-[13px] font-semibold mb-1">Lightroom metadata</div>
                  <p className="text-[12px] text-muted mb-1">Your stars and colour labels are written as they are; otherwise favourites get 5 stars and photos worth a check a yellow label. Every copy gets keywords for its people and shot group.</p>
                  <Toggle checked={opts.xmpSidecars} onChange={(v) => setOpts((o) => ({ ...o, xmpSidecars: v }))} label="Lightroom sidecars for RAW files"
                    description="Writes a small .xmp file beside each RAW copy (CR2, NEF, ARW…). An .xmp already in the folder is never replaced." />
                  <Toggle checked={opts.xmpEmbed} onChange={(v) => setOpts((o) => ({ ...o, xmpEmbed: v }))} label="Write Lightroom metadata into JPEG copies"
                    description="Lightroom ignores sidecars for JPEG, so this writes into the copies. The originals are unchanged; each copy differs only by its XMP block and is checked against the original. Photos that already have a rating, label or keywords are left as they are." />
                </div>
                {plan.problems.map((p) => <div key={p} className="mt-3 text-[13px] text-error flex gap-2"><TriangleAlert className="size-4 shrink-0" />{p}</div>)}
                {plan.warnings.map((w) => <div key={w} className="mt-2 text-[12px] text-warning">{w}</div>)}
                <Button className="mt-4" icon={<Download className="size-4" />} loading={busy} disabled={plan.problems.length > 0 || !!running}
                  onClick={() => void go(() => call(px.exports.start(projectId, undefined, opts)))}>Export {formatCount(plan.count)} photos</Button>
                {running && <p className="text-[12px] text-muted mt-2">Another export is running; one export runs at a time.</p>}
              </div>
            )}
          </Card>

          <Card className="p-5">
            <h3 className="text-[15px] font-semibold mb-3">Exports and reports</h3>
            {history.length === 0 ? <p className="text-[13px] text-muted">No exports of this project yet.</p> : (
              <div className="flex flex-col divide-y divide-line">
                {history.map((h) => (
                  <div key={h.id} className="py-3 flex items-center gap-3 flex-wrap" data-testid="export-row">
                    <span className={cx('text-[11px] px-2 py-0.5 rounded-full', STATUS[h.status].cls)}>{STATUS[h.status].label}</span>
                    <div className="flex-1 min-w-[200px]">
                      <div className="text-[13px] font-medium">{formatDate(h.startedAt)} · {formatCount(h.copied + h.skipped)} of {formatCount(h.total)} photos · {formatBytes(h.totalBytes)}</div>
                      <div className="text-[11px] text-muted break-all">{h.folder}{h.failed ? ` · ${h.failed} not copied` : ''}{h.error && h.status !== 'done' ? ` · ${h.error}` : ''}</div>
                    </div>
                    <Button size="sm" variant="ghost" icon={<FolderOpen className="size-4" />} onClick={() => open(h.id, 'folder')}>Folder</Button>
                    <Button size="sm" variant="ghost" icon={<FileText className="size-4" />} disabled={!h.reportHtml} onClick={() => open(h.id, 'html')} title={h.reportHtml ? undefined : 'Written when the export finishes'}>Report</Button>
                    <Button size="sm" variant="ghost" icon={<FileSpreadsheet className="size-4" />} disabled={!h.reportCsv} onClick={() => open(h.id, 'csv')}>CSV</Button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        <Card className="p-5 text-[13px] text-fg-2 space-y-3">
          <h3 className="text-[15px] font-semibold text-fg">How export works</h3>
          <p>Pixvani copies only the photos marked as kept in Selections. Left-out photos stay where they are; nothing is deleted anywhere.</p>
          <p>If the drive is unplugged or Pixvani is closed, progress is saved per photo. Resume copies what is left; photos already copied are not copied again.</p>
          <p>Changed your selection after exporting? Export again: the new export goes into its own folder, so earlier exports stay as they were.</p>
        </Card>
      </div>
      <ConfirmDialog open={confirmCancel} title="Cancel this export?" danger confirmLabel="Cancel export"
        body="Photos already copied stay in the export folder. The export cannot be resumed after cancelling; you can start a new one."
        onConfirm={() => { setConfirmCancel(false); void go(() => call(px.exports.cancel())) }} onClose={() => setConfirmCancel(false)} />
    </div>
  )
}

function SELECTION_LABEL(p: ExportPlan) { return p.undecided ? `${formatCount(p.undecided)} still undecided are not included` : 'as selected in Selections' }
