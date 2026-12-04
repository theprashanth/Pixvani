import { FolderOpen, HardDrive, PlusCircle, SquareCheckBig } from 'lucide-react'
import type { ReactNode } from 'react'
import { useApp } from '../../stores/app'
import { Card, SectionTitle } from '../ui'

function Action({ icon, label, tone, onClick }: { icon: ReactNode; label: string; tone: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className={`flex-1 min-w-0 h-[104px] rounded-xl flex flex-col items-center justify-center gap-2 text-[14px] font-medium text-fg transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md ${tone}`}>
      <span className="[&>svg]:size-7 [&>svg]:stroke-[1.6]">{icon}</span>
      <span className="text-center leading-tight px-1">{label}</span>
    </button>
  )
}

export function QuickActions({ onConnectStorage }: { onConnectStorage: () => void }) {
  const navigate = useApp((s) => s.navigate)
  return (
    <Card className="p-5">
      <SectionTitle>Quick Actions</SectionTitle>
      <div className="flex gap-3">
        <Action icon={<PlusCircle className="text-primary" />} tone="bg-primary-soft" label="New Project" onClick={() => navigate('new-project')} />
        <Action icon={<FolderOpen className="text-info" />} tone="bg-info-bg" label="Open Project" onClick={() => navigate('projects')} />
        <Action icon={<HardDrive className="text-[#DB2777]" />} tone="bg-pink-bg" label="Connect Storage" onClick={onConnectStorage} />
        <Action icon={<SquareCheckBig className="text-[#EA580C]" />} tone="bg-orange-bg" label="View Selections" onClick={() => navigate('selections')} />
      </div>
    </Card>
  )
}
