import { ArrowRight, FolderOpen, FolderPlus, ImageIcon, Play, Plus, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { SELECTION_MODES } from '@shared/constants'
import type { Project, SelectionSummary } from '@shared/types'
import { Header } from '../components/Header'
import { Button, Card, EmptyState, StatusBadge } from '../components/ui'
import { rowKeys } from '../lib/a11y'
import { ProjectActionsMenu } from '../components/ProjectActions'
import { useApp } from '../stores/app'
import { api, call } from '../services/api'
import { cx, formatBytes, formatCount, formatDate } from '../lib/format'
import { changeDestination } from '../lib/destination'
import { canStart, isReviewable, isRunning, projectHome, startLabel, thumbUrl } from '../lib/progress'

export function Projects() {
  const { pageParams, navigate, toast, projects: active, progress, runAction } = useApp()
  const [showArchived, setShowArchived] = useState(false)
  const [all, setAll] = useState<Project[] | null>(null)
  const [selected, setSelected] = useState<number | null>(pageParams.projectId ?? null)

  const load = () => call(api().projects.list({ includeArchived: showArchived })).then(setAll).catch((e) => toast('error', (e as Error).message))
  useEffect(() => { void load() }, [showArchived, active]) // eslint-disable-line react-hooks/exhaustive-deps

  const list = all ?? []
  const current = list.find((p) => p.id === selected) ?? list[0] ?? null
  const reviewable = (p: Project) => isReviewable(p.status)
  const open = (p: Project) => navigate(projectHome(p.status), { projectId: p.id })
  const [sel, setSel] = useState<SelectionSummary | null>(null)
  useEffect(() => {
    setSel(null)
    if (current && reviewable(current)) void call(api().selection.summary(current.id)).then(setSel).catch(() => undefined)
  }, [current?.id, current?.status]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="animate-page pb-8">
      <Header title="Projects" subtitle="All your event collections" actions={<Button icon={<Plus className="size-4" />} onClick={() => navigate('new-project')}>New Project</Button>} />
      <label className="flex items-center gap-2 text-[13px] text-fg-2 mb-4 w-fit cursor-pointer">
        <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} className="accent-[var(--px-primary)]" />Show archived projects
      </label>
      {all && list.length === 0 ? (
        <Card className="p-6"><EmptyState icon={<FolderPlus />} title="No projects yet" body="Connect your SSD or select a folder to begin finding your best photographs." action={<Button onClick={() => navigate('new-project')}>Create First Project</Button>} /></Card>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_400px] gap-6 items-start">
          <Card className="p-2">
            <ul>
              {list.map((p) => (
                <li key={p.id} onClick={() => setSelected(p.id)} onDoubleClick={() => open(p)} {...rowKeys(() => open(p))} title="Click to see details, double-click to open" aria-current={current?.id === p.id ? 'true' : undefined} aria-label={p.name}
                  className={cx('flex items-center gap-4 p-3 rounded-xl cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-primary', current?.id === p.id ? 'bg-primary-soft' : 'hover:bg-bg')}>
                  <div className="w-[84px] h-[52px] rounded-thumb bg-primary-soft text-primary/60 flex items-center justify-center shrink-0 border border-line overflow-hidden">
                    {p.coverImageId ? <img src={thumbUrl(p.id, p.coverImageId)} alt="" className="size-full object-cover" /> : <ImageIcon className="size-5" />}</div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[15px] font-semibold truncate"><span className="hover:underline hover:text-primary" onClick={(e) => { e.stopPropagation(); open(p) }}
                      title={reviewable(p) ? 'Open in Selections' : 'Open in AI Processing'}>{p.name}</span>{p.archived && <span className="ml-2 text-[11px] text-muted font-normal">Archived</span>}</div>
                    <div className="text-[13px] text-fg-2">{p.eventType} · {formatDate(p.eventDate ?? p.createdAt)} · {formatCount(p.totalPhotos)} photos</div>
                  </div>
                  <StatusBadge status={p.status} />
                  <div onClick={(e) => e.stopPropagation()}><ProjectActionsMenu project={p} onChanged={() => void load()} /></div>
                </li>
              ))}
            </ul>
          </Card>
          {current && (
            <Card className="p-5 text-[13px]">
              <div className="flex items-start gap-3 mb-1">
                <h3 className="text-[17px] font-semibold flex-1" data-selectable>{current.name}</h3>
                <Button size="sm" icon={<ArrowRight className="size-4" />} onClick={() => open(current)}>{reviewable(current) ? 'Open selections' : 'Open processing'}</Button>
              </div>
              <div className="mb-4"><StatusBadge status={current.status} /></div>
              <dl className="grid grid-cols-[120px_1fr] gap-y-2">
                <dt className="text-fg-2">Event</dt><dd>{current.eventType}{current.eventDate && ` · ${formatDate(current.eventDate)}`}</dd>
                <dt className="text-fg-2">Created</dt><dd>{formatDate(current.createdAt)}</dd>
                <dt className="text-fg-2">Photos</dt><dd>{formatCount(current.totalPhotos)} found{sel ? ` · ${formatCount(sel.keep)} kept` : ''}{sel && sel.review > 0 ? <span className="text-warning"> · {formatCount(sel.review)} worth a check</span> : null}</dd>
                <dt className="text-fg-2">Mode</dt><dd>{SELECTION_MODES.find((m) => m.id === current.selectionMode)?.label}</dd>
                <dt className="text-fg-2">Destination</dt>
                <dd className="flex items-start gap-2"><span className="break-all flex-1" data-selectable>{current.destinationPath}</span>
                  <button className="text-primary font-medium shrink-0 hover:underline" data-testid="change-destination" title="Choose where this project's exports go. Earlier exports stay where they are."
                    onClick={() => void runAction(async () => { const r = await changeDestination(current); if (r) toast('success', `Exports now go to ${r.destinationPath}`) })}>Change…</button></dd>
                {current.notes && <><dt className="text-fg-2">Notes</dt><dd className="whitespace-pre-wrap" data-selectable>{current.notes}</dd></>}
              </dl>
              <h4 className="font-semibold mt-5 mb-2">Source folders</h4>
              <ul className="space-y-2">
                {current.sources.map((s) => (
                  <li key={s.id} className="rounded-lg border border-line p-3">
                    <div className="break-all" data-selectable>{s.path}</div>
                    <div className="text-fg-2 mt-0.5">{formatCount(s.photoCount)} photos · {formatBytes(s.totalBytes)} · {s.recursive ? 'with subfolders' : 'top level only'}</div>
                  </li>
                ))}
              </ul>
              <div className="flex gap-2 mt-5">
                <Button size="sm" variant="secondary" icon={<FolderOpen className="size-4" />} onClick={() => call(api().projects.openSourceFolder(current.id)).catch((e) => toast('error', e.message))}>Source</Button>
                <Button size="sm" variant="secondary" icon={<FolderOpen className="size-4" />} onClick={() => call(api().projects.openDestinationFolder(current.id)).catch((e) => toast('error', e.message))}>Destination</Button>
              </div>
              <div className="flex gap-2 mt-3">
                {canStart(current.status) && <Button size="sm" icon={<Play className="size-4" />} disabled={isRunning(progress)} title={isRunning(progress) ? 'Another project is processing' : undefined}
                  onClick={() => void runAction(() => call(api().processing.start(current.id))).then((ok) => ok && navigate('processing', { projectId: current.id }))}>{startLabel(current.status)}</Button>}
                <Button size="sm" variant="secondary" icon={<Sparkles className="size-4" />} onClick={() => navigate('processing', { projectId: current.id })}>View Processing</Button>
              </div>
              <p className="mt-4 text-[12px] text-muted">Double-click a project, or click its name, to open it.</p>
            </Card>
          )}
        </div>
      )}
    </div>
  )
}
