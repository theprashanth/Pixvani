import { ImageIcon, Pause, Play, Sparkles } from 'lucide-react'
import { useApp } from '../../stores/app'
import { api, call } from '../../services/api'
import { Card, ProgressBar, SectionTitle } from '../ui'
import { STAGE_LABEL, formatDuration, isRunning, thumbUrl } from '../../lib/progress'
import { formatCount } from '../../lib/format'

/** Shows the real active job (from main-process progress events), or paused projects that can resume. */
export function ProcessingCard() {
  const { engine, navigate, projects, progress, runAction } = useApp()
  const running = isRunning(progress)
  const paused = projects.filter((p) => p.status === 'paused' || p.status === 'source_disconnected')
  const pct = progress?.total ? (progress.processed / progress.total) * 100 : null
  return (
    <Card className="p-5">
      <SectionTitle action={<button onClick={() => navigate('processing', progress ? { projectId: progress.projectId } : {})} className="text-primary text-[14px] font-medium hover:underline">View Details</button>}>Processing in Progress</SectionTitle>
      {running && progress ? (
        <div>
          <div className="flex items-center gap-4">
            <div className="w-[96px] h-[64px] rounded-thumb bg-bg border border-line overflow-hidden flex items-center justify-center shrink-0">
              {progress.currentImageId ? <img src={thumbUrl(progress.projectId, progress.currentImageId)} alt="" className="size-full object-cover" /> : <ImageIcon className="size-6 text-muted" />}
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-[15px] font-semibold truncate">{progress.projectName}</div>
              <div className="text-[13px] text-fg-2">{progress.state === 'pausing' ? 'Pausing…' : STAGE_LABEL[progress.stage]}</div>
            </div>
            <div className="text-[18px] font-bold">{pct != null ? `${Math.floor(pct)}%` : formatCount(progress.processed)}</div>
          </div>
          <div className="mt-3">{pct != null ? <ProgressBar value={pct} /> : <div className="h-2 rounded-full bg-line overflow-hidden relative"><div className="absolute inset-y-0 w-1/3 rounded-full bg-gradient-to-r from-grad-start to-grad-end animate-[px-indet_1.2s_ease-in-out_infinite]" /></div>}</div>
          <div className="flex justify-between items-center mt-2 text-[12px] text-fg-2">
            <span>{formatCount(progress.processed)}{progress.total != null && ` / ${formatCount(progress.total)}`} · {progress.ratePerSec ? `${progress.ratePerSec.toFixed(1)}/s` : '—'} · {formatDuration(progress.elapsedMs)}{progress.etaMs != null && ` · ~${formatDuration(progress.etaMs)} left`}</span>
            <button disabled={progress.state !== 'running'} onClick={() => void runAction(() => call(api().processing.pause(progress.projectId)))} className="flex items-center gap-1 text-primary disabled:text-muted"><Pause className="size-3.5" />Pause</button>
          </div>
        </div>
      ) : paused.length > 0 ? (
        <ul className="space-y-2">
          {paused.slice(0, 3).map((p) => (
            <li key={p.id} className="flex items-center gap-3 text-[13px]">
              <span className="flex-1 truncate"><span className="font-semibold">{p.name}</span> <span className="text-fg-2">— {p.status === 'paused' ? 'paused, progress saved' : 'source drive disconnected'}</span></span>
              <button onClick={() => void runAction(() => call(api().processing.start(p.id)))} className="flex items-center gap-1 text-primary font-medium"><Play className="size-3.5" />Resume</button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="flex items-center gap-4 py-3">
          <div className="size-12 rounded-xl bg-primary-soft text-primary flex items-center justify-center"><Sparkles className="size-6" /></div>
          <div>
            <div className="text-[15px] font-semibold">No active processing</div>
            <div className="text-[13px] text-fg-2">{engine?.state === 'ready' ? 'The local AI engine is idle and ready.' : engine?.message ?? 'Checking the local AI engine…'}</div>
          </div>
        </div>
      )}
    </Card>
  )
}
