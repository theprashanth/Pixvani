import { Eye } from 'lucide-react'
import { useRef } from 'react'
import { useApp } from '../stores/app'
import { Header } from '../components/Header'
import { HeroBanner } from '../components/dashboard/HeroBanner'
import { StatsRow } from '../components/dashboard/StatsRow'
import { RecentProjects } from '../components/dashboard/RecentProjects'
import { QuickActions } from '../components/dashboard/QuickActions'
import { ProcessingCard } from '../components/dashboard/ProcessingCard'
import { StorageCard } from '../components/dashboard/StorageCard'

export function Dashboard() {
  const { prefs, updatePrefs } = useApp()
  const storageRef = useRef<HTMLDivElement>(null)
  return (
    <div className="animate-page">
      <Header title={<>Welcome to <span className="bg-gradient-to-r from-grad-start to-grad-end bg-clip-text text-transparent">Pixvani</span></>}
        subtitle="AI-powered wedding photo selection & culling" />
      <div className="flex flex-col gap-6 pb-8">
        {prefs?.showHero !== false ? <HeroBanner /> : (
          <button onClick={() => void updatePrefs({ showHero: true })} className="self-start text-[12px] text-fg-2 hover:text-primary flex items-center gap-1.5"><Eye className="size-3.5" />Show welcome banner</button>
        )}
        <StatsRow />
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-6 items-start">
          <RecentProjects />
          <div className="flex flex-col gap-6">
            <QuickActions onConnectStorage={() => storageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })} />
            <ProcessingCard />
            <StorageCard ref={storageRef} />
          </div>
        </div>
      </div>
    </div>
  )
}
