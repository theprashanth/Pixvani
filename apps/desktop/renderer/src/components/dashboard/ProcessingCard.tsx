import { Sparkles } from 'lucide-react'
import { useApp } from '../../stores/app'
import { Card, SectionTitle } from '../ui'

/**
 * Shows real processing jobs only. The processing pipeline ships in Phase 2+, so until a job
 * exists this card shows an honest idle state rather than a simulated progress bar.
 */
export function ProcessingCard() {
  const { engine, navigate, projects } = useApp()
  const active = projects.filter((p) => p.status === 'scanning' || p.status === 'analyzing' || p.status === 'paused')
  return (
    <Card className="p-5">
      <SectionTitle action={<button onClick={() => navigate('processing')} className="text-primary text-[14px] font-medium hover:underline">View Details</button>}>Processing in Progress</SectionTitle>
      {active.length === 0 && (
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
