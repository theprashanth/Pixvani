import { BarChart3, Sparkles, SquareCheckBig, Users } from 'lucide-react'
import { useEffect } from 'react'
import { useApp } from './stores/app'
import { useResolvedTheme } from './hooks/useTheme'
import { Sidebar } from './components/Sidebar'
import { Toasts } from './components/Toasts'
import { Dashboard } from './pages/Dashboard'
import { NewProject } from './pages/NewProject'
import { Projects } from './pages/Projects'
import { Settings } from './pages/Settings'
import { Help } from './pages/Help'
import { Placeholder } from './pages/Placeholder'

export function App() {
  const { init, page, loaded, loadError, pageParams } = useApp()
  useResolvedTheme()
  useEffect(() => { void init() }, [init])

  let content
  switch (page) {
    case 'dashboard': content = <Dashboard />; break
    case 'new-project': content = <NewProject key={pageParams.sourcePath ?? 'new'} />; break
    case 'projects': content = <Projects key={pageParams.projectId ?? 'all'} />; break
    case 'settings': content = <Settings />; break
    case 'help': content = <Help />; break
    case 'processing': content = <Placeholder title="AI Processing" subtitle="Live scanning and analysis progress" icon={<Sparkles />} heading="No processing jobs" body="Scanning, duplicate detection and AI analysis progress will appear here with real, live counts." phase="Arrives in Phase 2–6" />; break
    case 'selections': content = <Placeholder title="Selections" subtitle="Review, compare and override AI picks" icon={<SquareCheckBig />} heading="Nothing to review yet" body="After a project is analysed, its groups, best picks and uncertain results will appear here for review." phase="Arrives in Phase 7" />; break
    case 'reports': content = <Placeholder title="Reports" subtitle="Project summaries, CSV and HTML reports" icon={<BarChart3 />} heading="No reports yet" body="Reports are generated from real analysis and export results." phase="Arrives in Phase 8" />; break
    case 'galleries': content = <Placeholder title="Client Galleries" subtitle="Private galleries for couples and families" icon={<Users />} heading="Coming Soon" body="Client Galleries is a future module. The core local photo-selection workflow comes first; no cloud account is required for Pixvani today." phase="Future module" />; break
  }

  return (
    <div className="h-full flex">
      <Sidebar />
      <main className="flex-1 min-w-0 h-full overflow-y-auto overflow-x-hidden">
        <div className="px-6 2xl:px-8 max-w-[1680px] mx-auto">
          {!loaded ? <div className="pt-24 text-center text-fg-2">Loading…</div>
            : loadError ? <div className="pt-24 text-center text-error" data-selectable>Pixvani could not load its data: {loadError}</div>
            : content}
        </div>
      </main>
      <Toasts />
    </div>
  )
}
