import { AlertTriangle, Check, FolderOpen, ImageIcon, Loader2, Pause, Play, RotateCcw, Sparkles, Square } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ImageSummary, JobEvent, ProjectScanSummary } from '@shared/types'
import { Header } from '../components/Header'
import { Button, Card, ConfirmDialog, EmptyState, ProgressBar, StatusBadge } from '../components/ui'
import { useApp } from '../stores/app'
import { api, call } from '../services/api'
import { cx, formatBytes, formatCount, relativeTime } from '../lib/format'
import { STAGE_LABEL, canStart, formatDuration, isRunning, startLabel, thumbUrl } from '../lib/progress'

const PIPELINE = [
  { key: 'checking', label: 'Check sources' },
  { key: 'discovery', label: 'Discover photos' },
  { key: 'metadata', label: 'Metadata & thumbnails' },
  { key: 'fingerprints', label: 'Fingerprints' },
  { key: 'faces', label: 'Faces & people' },
  { key: 'quality', label: 'Quality metrics' },
  { key: 'people', label: 'Recognise people' },
  { key: 'grouping', label: 'Face-aware groups' },
  { key: 'selection', label: 'Best photo selection' }
] as const

/** Scanned photos are listed PAGE at a time; the IPC call returns at most CHUNK rows. */
const PAGE = 120, CHUNK = 500

export function Processing() {
  const { projects, progress, pageParams, navigate, runAction } = useApp()
  const [projectId, setProjectId] = useState<number | null>(progress?.projectId ?? pageParams.projectId ?? projects[0]?.id ?? null)
  const [summary, setSummary] = useState<ProjectScanSummary | null>(null)
  const [log, setLog] = useState<JobEvent[]>([])
  const [images, setImages] = useState<ImageSummary[]>([])
  const [filter, setFilter] = useState<'done' | 'failed'>('done')
  const [shown, setShown] = useState(PAGE)
  const [confirmCancel, setConfirmCancel] = useState(false)
  const project = projects.find((p) => p.id === projectId) ?? null
  const live = progress && progress.projectId === projectId ? progress : null
  const running = isRunning(live)

  const req = useRef(0)
  const reload = useCallback(async () => {
    if (!projectId) return
    const my = ++req.current
    const px = api()
    const status = filter === 'failed' ? 'problem' as const : 'done' as const
    // Everything the user has paged to so far, fetched in IPC-sized chunks.
    const fetchShown = async () => {
      const out: ImageSummary[] = []
      while (out.length < shown) {
        const want = Math.min(CHUNK, shown - out.length)
        const batch = await call(px.processing.images(projectId, { offset: out.length, limit: want, status }))
        out.push(...batch)
        if (batch.length < want) break
      }
      return out
    }
    const [s, l, imgs] = await Promise.all([call(px.processing.summary(projectId)), call(px.processing.log(projectId)), fetchShown()])
    if (my !== req.current) return // a newer reload (other project, filter or page) is under way
    setSummary(s)
    setLog(l)
    setImages(imgs)
  }, [projectId, filter, shown])

  useEffect(() => { void reload() }, [reload])
  useEffect(() => setShown(PAGE), [projectId, filter])
  useEffect(() => api().processing.onLog((e) => { if (e.projectId === projectId) setLog((l) => [e, ...l].slice(0, 200)) }), [projectId])
  // Throttled refresh of counts/thumbnails while a job is live.
  const last = useRef(0)
  useEffect(() => {
    if (!live) return
    const now = Date.now()
    if (now - last.current > 1500 || !running) { last.current = now; void reload() }
  }, [live, running, reload])

  if (projects.length === 0) {
    return (
      <div className="animate-page">
        <Header title="AI Processing" subtitle="Live scanning and analysis progress" />
        <Card className="p-6"><EmptyState icon={<Sparkles />} title="No projects yet" body="Create a project to scan your photos." action={<Button onClick={() => navigate('new-project')}>Create First Project</Button>} /></Card>
      </div>
    )
  }

  const px = api()
  const stageIdx = live ? PIPELINE.findIndex((s) => s.key === live.stage) : -1
  const scanned = summary && summary.total > 0 && summary.pending === 0 && project?.status === 'in_review'
  const pct = live?.total ? (live.processed / live.total) * 100 : null

  return (
    <div className="animate-page pb-8">
      <Header title="AI Processing" subtitle="Live scanning and analysis progress" />

      <Card className="p-5 mb-6">
        <div className="flex flex-wrap items-center gap-4">
          <select aria-label="Project" className="h-11 px-3 rounded-btn border border-line bg-card text-[14px] font-semibold min-w-[260px]" value={projectId ?? ''} onChange={(e) => setProjectId(Number(e.target.value))}>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {project && <StatusBadge status={project.status} />}
          <div className="flex-1" />
          {project && !running && canStart(project.status) && (
            <Button icon={<Play className="size-4" />} onClick={() => void runAction(() => call(px.processing.start(project.id)))} disabled={!!progress && isRunning(progress)}
              title={progress && isRunning(progress) ? 'Another project is processing' : undefined}>{startLabel(project.status)}</Button>
          )}
          {project && !running && !canStart(project.status) && <Button variant="secondary" icon={<RotateCcw className="size-4" />} onClick={() => void runAction(() => call(px.processing.start(project.id)))}>Rescan Folder</Button>}
          {running && <Button variant="secondary" icon={<Pause className="size-4" />} disabled={live!.state !== 'running'} onClick={() => void runAction(() => call(px.processing.pause(project!.id)))}>Pause</Button>}
          {running && <Button variant="secondary" icon={<Square className="size-4" />} disabled={live!.state === 'cancelling'} onClick={() => setConfirmCancel(true)}>Cancel</Button>}
          {!running && summary && summary.failed + summary.missing > 0 && (
            <Button variant="secondary" icon={<RotateCcw className="size-4" />} onClick={() => void runAction(() => call(px.processing.retryFailed(project!.id)))}>Retry Failed ({summary.failed + summary.missing})</Button>
          )}
        </div>
        {project && (
          <div className="mt-4 grid grid-cols-[110px_1fr] gap-y-1 text-[13px]">
            <span className="text-fg-2">Source</span>
            <span className="truncate" data-selectable title={project.sources.map((s) => s.path).join('\n')}>{project.sources.map((s) => s.path).join(' · ')}</span>
            <span className="text-fg-2">Destination</span>
            <span className="truncate flex items-center gap-2" data-selectable>{project.destinationPath}
              <button aria-label="Open destination" onClick={() => void runAction(() => call(px.projects.openDestinationFolder(project.id)))} className="text-muted hover:text-primary"><FolderOpen className="size-3.5" /></button></span>
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_360px] gap-6 items-start">
        <div className="flex flex-col gap-6 min-w-0">
          <Card className="p-5">
            <div className="flex items-start gap-5">
              <div className="w-[180px] h-[120px] rounded-thumb bg-bg border border-line overflow-hidden flex items-center justify-center shrink-0">
                {live?.currentImageId ? <img src={thumbUrl(live.projectId, live.currentImageId)} alt="Current photo" className="size-full object-cover" />
                  : project?.coverImageId ? <img src={thumbUrl(project.id, project.coverImageId)} alt="" className="size-full object-cover" />
                  : <ImageIcon className="size-8 text-muted" />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 text-[16px] font-semibold">
                  {running && <Loader2 className="size-4 animate-spin text-primary" />}
                  {live ? (live.state === 'running' ? STAGE_LABEL[live.stage] : live.state === 'pausing' ? 'Pausing after current batch…' : live.state === 'cancelling' ? 'Cancelling…'
                    : live.state === 'disconnected' ? 'Source drive disconnected' : live.state === 'failed' ? 'Processing stopped' : live.state === 'paused' ? 'Paused' : live.state === 'cancelled' ? 'Cancelled' : 'Scan complete')
                    : scanned ? 'Analysis complete' : project?.status === 'paused' ? 'Paused — progress saved' : 'Not running'}
                </div>
                {live?.message && <p className="text-[13px] text-error mt-1" data-selectable>{live.message}</p>}
                {live?.currentFile && running && <p className="text-[12px] text-muted truncate mt-1" data-selectable>{live.currentFile}</p>}
                <div className="mt-3">
                  {running && pct == null ? (
                    <div className="h-2 rounded-full bg-line overflow-hidden relative" role="progressbar" aria-label="Indeterminate progress">
                      <div className="absolute inset-y-0 w-1/3 rounded-full bg-gradient-to-r from-grad-start to-grad-end animate-[px-indet_1.2s_ease-in-out_infinite]" />
                    </div>
                  ) : <ProgressBar value={pct ?? (scanned ? 100 : 0)} />}
                </div>
                <div className="mt-3 grid grid-cols-2 md:grid-cols-4 gap-3 text-[13px]">
                  <Metric label={live?.stage === 'discovery' ? 'Found' : 'Processed'} value={live ? `${formatCount(live.processed)}${live.total != null ? ` / ${formatCount(live.total)}` : ''}` : '—'} />
                  <Metric label="Speed" value={live?.ratePerSec ? `${live.ratePerSec.toFixed(1)} photos/s` : '—'} />
                  <Metric label="Elapsed" value={formatDuration(live?.elapsedMs)} />
                  <Metric label="Remaining" value={running && live?.etaMs != null ? `~${formatDuration(live.etaMs)}` : '—'} />
                </div>
              </div>
            </div>
            <ol className="mt-5 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${PIPELINE.length}, minmax(0, 1fr))` }} data-testid="pipeline">
              {PIPELINE.map((s, i) => {
                const done = scanned || (stageIdx > i) || live?.stage === 'done'
                const current = running && stageIdx === i
                return (
                  <li key={s.key} className="flex flex-col items-center text-center gap-1.5">
                    <span className={cx('size-7 rounded-full flex items-center justify-center border', done ? 'bg-success border-success text-white' : current ? 'border-primary text-primary' : 'border-line text-muted')}>
                      {done ? <Check className="size-4" /> : current ? <Loader2 className="size-4 animate-spin" />  : <span className="size-1.5 rounded-full bg-current" />}
                    </span>
                    <span className={'text-[12px] leading-tight text-fg'}>{s.label}</span>
                  </li>
                )
              })}
            </ol>
          </Card>

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <SmallStat label="Photos found" value={formatCount(summary?.total)} sub={formatBytes(summary?.totalBytes)} />
            <SmallStat label="Metadata & thumbnails" value={formatCount(summary?.done)} sub={summary?.pending ? `${formatCount(summary.pending)} pending` : 'done'} />
            <SmallStat label="Could not read" value={formatCount((summary?.failed ?? 0) + (summary?.unsupported ?? 0))} sub={summary?.missing ? `${formatCount(summary.missing)} missing` : undefined} tone={summary && summary.failed + summary.unsupported > 0 ? 'text-warning' : undefined} />
            <SmallStat label="Fingerprinted" value={formatCount(summary?.fingerprinted)} sub="for duplicate detection" />
            <SmallStat label="RAW + JPEG pairs" value={formatCount(summary?.rawJpegPairs)} sub={summary ? `${formatCount(summary.withCaptureTime)} with capture time` : undefined} />
          </div>

          <Card className="p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[17px] font-semibold">Scanned photos</h2>
              <div className="flex gap-1 p-1 rounded-btn bg-bg border border-line text-[12px]">
                {(['done', 'failed'] as const).map((f) => (
                  <button key={f} onClick={() => setFilter(f)} className={cx('px-3 h-7 rounded-md', filter === f ? 'bg-card shadow-sm font-semibold text-fg' : 'text-fg-2')}>{f === 'done' ? 'Preview' : 'Errors'}</button>
                ))}
              </div>
            </div>
            {images.length === 0 ? <p className="text-[13px] text-muted py-6 text-center">{filter === 'done' ? 'Thumbnails appear here as photos are processed.' : 'No errors.'}</p>
              : filter === 'done' ? (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2">
                  {images.map((im) => (
                    <figure key={im.id} className="group relative aspect-[4/3] rounded-thumb overflow-hidden bg-bg border border-line" title={`${im.relPath}\n${im.width}×${im.height}${im.captureTime ? `\n${im.captureTime.replace('T', ' ')}` : ''}${im.cameraModel ? `\n${im.cameraMake ?? ''} ${im.cameraModel}` : ''}`}>
                      <img loading="lazy" src={thumbUrl(projectId!, im.id)} alt={im.filename} className="size-full object-cover" />
                      <figcaption className="absolute inset-x-0 bottom-0 px-1.5 py-0.5 text-[10px] text-white bg-black/50 truncate opacity-0 group-hover:opacity-100">{im.filename}</figcaption>
                    </figure>
                  ))}
                </div>
              ) : (
                <ul className="divide-y divide-line text-[13px]">
                  {images.map((im) => (
                    <li key={im.id} className="py-2 flex gap-3"><AlertTriangle className="size-4 text-warning shrink-0 mt-0.5" />
                      <span className="min-w-0"><span className="block truncate font-medium" data-selectable>{im.relPath}</span><span className="text-fg-2">{im.metaStatus}: {im.metaError}</span></span></li>
                  ))}
                </ul>
              )}
            {(() => {
              const total = filter === 'done' ? summary?.done ?? 0 : (summary?.failed ?? 0) + (summary?.unsupported ?? 0) + (summary?.missing ?? 0)
              return images.length > 0 && (
                <div className="flex items-center gap-3 mt-4 text-[12px] text-fg-2">
                  <span>Showing {formatCount(images.length)} of {formatCount(Math.max(total, images.length))}</span>
                  {images.length < total && images.length >= shown && <>
                    <Button size="sm" variant="secondary" onClick={() => setShown((n) => n + PAGE)}>Show more</Button>
                    <Button size="sm" variant="ghost" onClick={() => setShown(total)}>Show all</Button>
                  </>}
                </div>
              )
            })()}
          </Card>
        </div>

        <Card className="p-5">
          <h2 className="text-[17px] font-semibold mb-3">Activity log</h2>
          {log.length === 0 ? <p className="text-[13px] text-muted">No activity yet.</p> : (
            <ul className="space-y-2.5 max-h-[640px] overflow-auto pr-1">
              {log.map((e) => (
                <li key={e.id} className="text-[12px] flex gap-2">
                  <span className={cx('mt-1 size-1.5 rounded-full shrink-0', { info: 'bg-info', success: 'bg-success', warning: 'bg-warning', error: 'bg-error' }[e.level])} />
                  <span className="min-w-0"><span className="block text-fg break-words" data-selectable>{e.message}</span><span className="text-muted">{relativeTime(e.createdAt)}</span></span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <ConfirmDialog open={confirmCancel} onClose={() => setConfirmCancel(false)} title="Cancel processing?" confirmLabel="Cancel Processing" danger
        body={<p className="text-[14px]">Photos already processed are kept, and scanning again continues where it stopped. Your original photos are not affected.</p>}
        onConfirm={() => runAction(() => call(px.processing.cancel(project!.id))).then(() => undefined)} />
    </div>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div><div className="text-muted text-[12px]">{label}</div><div className="font-semibold text-fg">{value}</div></div>
}
function SmallStat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <Card className="p-4">
      <div className="text-[12px] text-fg-2">{label}</div>
      <div className={cx('text-[22px] font-bold tracking-tight', tone)}>{value}</div>
      {sub && <div className="text-[12px] text-muted">{sub}</div>}
    </Card>
  )
}
