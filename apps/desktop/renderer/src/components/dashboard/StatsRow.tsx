import { CircleCheck, Database, Filter, Image, Images } from 'lucide-react'
import { useEffect, type ReactNode } from 'react'
import { useApp } from '../../stores/app'
import { formatBytes, formatCount } from '../../lib/format'
import { Card } from '../ui'

function Stat({ icon, value, label, tone, title }: { icon: ReactNode; value: string; label: string; tone: string; title?: string }) {
  return (
    <Card className="p-5 flex items-center gap-4 min-w-0" title={title}>
      <div className={`size-12 rounded-xl flex items-center justify-center shrink-0 [&>svg]:size-7 [&>svg]:stroke-[1.6] ${tone}`}>{icon}</div>
      <div className="min-w-0">
        <div className="text-[24px] 2xl:text-[28px] font-bold leading-tight tracking-tight text-fg truncate">{value}</div>
        <div className="text-[14px] text-fg-2 truncate">{label}</div>
      </div>
    </Card>
  )
}

export function StatsRow() {
  const s = useApp((st) => st.stats)
  const refresh = useApp((st) => st.refreshProjects)
  // Selections change these figures; recompute whenever the Dashboard opens.
  useEffect(() => { void refresh().catch(() => undefined) }, [refresh])
  return (
    <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
      <Stat icon={<Image />} tone="bg-primary-soft text-primary" value={formatCount(s?.totalProjects ?? 0)} label="Total Projects"
        title={s && s.incompleteProjects > 0 ? `${s.incompleteProjects} project(s) not yet finalized` : undefined} />
      <Stat icon={<Images />} tone="bg-primary-soft text-primary" value={formatCount(s?.photosAnalyzed ?? 0)} label="Photos Analyzed" />
      <Stat icon={<CircleCheck />} tone="bg-success-bg text-success" value={formatCount(s?.photosSelected ?? 0)} label="Photos Selected"
        title="Finalized selections across all projects" />
      <Stat icon={<Filter />} tone="bg-primary-soft text-primary" value={s?.photosFilteredPct == null ? '—' : `${s.photosFilteredPct.toFixed(1)}%`} label="Photos Filtered"
        title="Share of analysed photos not selected, counting only projects with finalized selections" />
      <Stat icon={<Database />} tone="bg-info-bg text-info" value={formatBytes(s?.exportSpaceSavedBytes ?? 0, 0)} label="Export Space Saved"
        title="Source size minus selected export size. Original files are never deleted, so this is not freed disk space." />
    </div>
  )
}
