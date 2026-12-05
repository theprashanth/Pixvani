import { BarChart3, CircleHelp, FolderOpen, HardDrive, House, PanelLeftClose, PanelLeftOpen, PlusCircle, Settings, Sparkles, SquareCheckBig, Usb, Users } from 'lucide-react'
import type { ReactNode } from 'react'
import type { EngineState } from '@shared/types'
import { useApp, type Page } from '../stores/app'
import { cx, formatBytes } from '../lib/format'
import { LogoMark } from './Logo'
import { isRunning } from '../lib/progress'

const NAV: { page: Page; label: string; icon: ReactNode; badge?: string }[] = [
  { page: 'dashboard', label: 'Dashboard', icon: <House /> },
  { page: 'new-project', label: 'New Project', icon: <PlusCircle /> },
  { page: 'projects', label: 'Projects', icon: <FolderOpen /> },
  { page: 'processing', label: 'AI Processing', icon: <Sparkles /> },
  { page: 'selections', label: 'Selections', icon: <SquareCheckBig /> },
  { page: 'galleries', label: 'Client Galleries', icon: <Users />, badge: 'Soon' },
  { page: 'reports', label: 'Exports & Reports', icon: <BarChart3 /> }
]
const NAV2: { page: Page; label: string; icon: ReactNode }[] = [
  { page: 'settings', label: 'Settings', icon: <Settings /> },
  { page: 'help', label: 'Help & Support', icon: <CircleHelp /> }
]

const ENGINE_LABEL: Record<EngineState, { text: string; dot: string }> = {
  initializing: { text: 'AI Engine Initializing', dot: 'bg-warning animate-pulse' },
  ready: { text: 'AI Engine Ready', dot: 'bg-success' },
  processing: { text: 'AI Engine Processing', dot: 'bg-info animate-pulse' },
  paused: { text: 'AI Engine Paused', dot: 'bg-warning' },
  offline: { text: 'AI Engine Offline', dot: 'bg-sidebar-muted' },
  error: { text: 'AI Engine Error', dot: 'bg-error' }
}

export function Sidebar() {
  const { page, navigate, prefs, updatePrefs, volumes, engine } = useApp()
  const collapsed = prefs?.sidebarCollapsed ?? false
  // Every drive: this Mac's disk first, then connected drives (at most 3 shown; the rest are counted).
  const drives = [...volumes].sort((a, b) => Number(b.isInternal) - Number(a.isInternal))
  const shown = drives.slice(0, 3)
  const progress = useApp((s) => s.progress)
  const busy = isRunning(progress)
  const eng = ENGINE_LABEL[busy && engine?.state === 'ready' ? 'processing' : engine?.state ?? 'initializing']

  const item = (n: { page: Page; label: string; icon: ReactNode; badge?: string }) => {
    const active = page === n.page
    return (
      <button key={n.page} onClick={() => navigate(n.page)} title={collapsed ? n.label : undefined} aria-current={active ? 'page' : undefined}
        className={cx('no-drag w-full flex items-center gap-3.5 rounded-xl text-[15px] transition-all duration-150',
          collapsed ? 'justify-center h-11' : 'px-4 h-12',
          active ? 'bg-gradient-to-r from-[#8B5CF6] to-[#6D28D9] text-white shadow-[0_6px_20px_-6px_rgba(124,58,237,0.7)]' : 'text-sidebar-text/85 hover:bg-sidebar-2 hover:text-white')}>
        <span className="[&>svg]:size-5 [&>svg]:stroke-[1.75] shrink-0">{n.icon}</span>
        {!collapsed && <span className="flex-1 text-left whitespace-nowrap truncate">{n.label}</span>}
        {!collapsed && n.badge && <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-sidebar-2 text-sidebar-muted">{n.badge}</span>}
      </button>
    )
  }

  return (
    <aside className={cx('h-full bg-sidebar flex flex-col shrink-0 transition-[width] duration-200 select-none', collapsed ? 'w-[72px]' : 'w-[248px]')}>
      <div className={cx('drag pt-11 pb-6 flex items-center gap-3', collapsed ? 'justify-center px-2' : 'px-6')}>
        <LogoMark size={collapsed ? 36 : 46} />
        {!collapsed && (
          <div>
            <div className="text-white text-[26px] leading-none font-medium tracking-tight">Pixvani</div>
            <div className="text-sidebar-text/80 text-[11px] mt-1.5 whitespace-nowrap">Your Moments. Your Choice.</div>
          </div>
        )}
      </div>

      <nav className={cx('flex flex-col gap-1.5', collapsed ? 'px-3' : 'px-4')} aria-label="Main">{NAV.map(item)}</nav>
      <div className={cx('my-5 border-t border-sidebar-2', collapsed ? 'mx-3' : 'mx-4')} />
      <nav className={cx('flex flex-col gap-1.5', collapsed ? 'px-3' : 'px-4')} aria-label="Secondary">{NAV2.map(item)}</nav>

      <div className="flex-1" />

      <div className={cx('pb-4', collapsed ? 'px-3' : 'px-4')}>
        {shown.length > 0 && !collapsed && (
          <div className="rounded-xl border border-sidebar-2 bg-sidebar-2/40 p-3 mb-3 flex flex-col gap-3" data-testid="sidebar-storage">
            {shown.map((v) => (
              <div key={v.mountPath} title={v.mountPath}>
                <div className="flex items-center gap-2.5">
                  {v.isInternal ? <HardDrive className="size-5 text-sidebar-text stroke-[1.5] shrink-0" /> : <Usb className="size-5 text-sidebar-text stroke-[1.5] shrink-0" />}
                  <div className="min-w-0">
                    <div className="text-white text-[13px] truncate">{v.name}</div>
                    <div className="text-sidebar-muted text-[11px]">{formatBytes(v.freeBytes)} free of {formatBytes(v.totalBytes, 0)}</div>
                  </div>
                </div>
                <div className="mt-1.5 h-1.5 rounded-full bg-sidebar-2 overflow-hidden">
                  <div className="h-full rounded-full bg-gradient-to-r from-grad-start to-[#7C3AED]" style={{ width: `${v.totalBytes ? ((v.totalBytes - v.freeBytes) / v.totalBytes) * 100 : 0}%` }} />
                </div>
              </div>
            ))}
            {drives.length > shown.length && <div className="text-sidebar-muted text-[11px]">+{drives.length - shown.length} more drive(s)</div>}
          </div>
        )}
        <button onClick={() => navigate('settings')} title={engine?.message}
          className={cx('no-drag w-full flex items-center gap-2.5 rounded-lg py-2 text-sidebar-text text-[13px] hover:bg-sidebar-2', collapsed ? 'justify-center' : 'px-3')}>
          <span className={cx('size-2.5 rounded-full shrink-0 ring-4 ring-white/5', eng.dot)} />
          {!collapsed && <span className="truncate">{eng.text}</span>}
        </button>
        <button onClick={() => updatePrefs({ sidebarCollapsed: !collapsed })} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className={cx('no-drag mt-1 w-full flex items-center gap-2.5 rounded-lg py-2 text-sidebar-muted text-[12px] hover:bg-sidebar-2 hover:text-white', collapsed ? 'justify-center' : 'px-3')}>
          {collapsed ? <PanelLeftOpen className="size-4" /> : <><PanelLeftClose className="size-4" /> Collapse</>}
        </button>
      </div>
    </aside>
  )
}

