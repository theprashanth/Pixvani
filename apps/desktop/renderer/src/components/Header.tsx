import { Bell, Check, ChevronDown, Moon, Settings, Sun, Monitor, UserRound, Info } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useApp } from '../stores/app'
import { cx, relativeTime } from '../lib/format'
import { Menu } from './ui'

export function Header({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="drag flex items-start justify-between gap-6 pt-7 pb-5">
      <div className="min-w-0">
        <h1 className="text-[30px] font-bold tracking-tight leading-tight text-fg">{title}</h1>
        {subtitle && <p className="text-[16px] text-fg-2 mt-1">{subtitle}</p>}
      </div>
      <div className="no-drag flex items-center gap-3 shrink-0">
        {actions}
        <ThemeToggle />
        <Notifications />
        <Profile />
      </div>
    </header>
  )
}

function ThemeToggle() {
  const { prefs, updatePrefs } = useApp()
  const theme = prefs?.theme ?? 'system'
  const next = theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light'
  const Icon = theme === 'light' ? Sun : theme === 'dark' ? Moon : Monitor
  return (
    <button onClick={() => updatePrefs({ theme: next })} aria-label={`Theme: ${theme}. Switch to ${next}`} title={`Theme: ${theme}`}
      className="size-12 rounded-xl bg-card border border-line shadow-card flex items-center justify-center text-fg hover:text-primary transition-colors">
      <Icon className="size-5" />
    </button>
  )
}

function Notifications() {
  const { notifications, markNotificationsRead } = useApp()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const unread = notifications.filter((n) => !n.read).length
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [open])
  const color = { info: 'text-info', success: 'text-success', warning: 'text-warning', error: 'text-error' }
  return (
    <div className="relative" ref={ref}>
      <button onClick={() => setOpen((o) => !o)} aria-label={`Notifications (${unread} unread)`}
        className="relative size-12 rounded-xl bg-card border border-line shadow-card flex items-center justify-center text-fg hover:text-primary transition-colors">
        <Bell className="size-5" />
        {unread > 0 && <span className="absolute top-2.5 right-2.5 size-2.5 rounded-full bg-error ring-2 ring-card" />}
      </button>
      {open && (
        <div className="animate-modal absolute right-0 mt-2 w-[380px] z-40 bg-card border border-line rounded-xl shadow-xl">
          <div className="flex items-center justify-between px-4 py-3 border-b border-line">
            <span className="font-semibold text-[14px]">Notifications</span>
            <button disabled={unread === 0} onClick={() => void markNotificationsRead()} className="text-[12px] text-primary disabled:text-muted flex items-center gap-1"><Check className="size-3.5" /> Mark all read</button>
          </div>
          <div className="max-h-[400px] overflow-auto">
            {notifications.length === 0 && <p className="px-4 py-8 text-center text-[13px] text-muted">You're all caught up.</p>}
            {notifications.map((n) => (
              <div key={n.id} className={cx('px-4 py-3 border-b border-line last:border-0 flex gap-3', !n.read && 'bg-primary-soft/40')}>
                <Info className={cx('size-4 mt-0.5 shrink-0', color[n.level])} />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-fg">{n.title}</div>
                  {n.body && <div className="text-[12px] text-fg-2 break-words" data-selectable>{n.body}</div>}
                  <div className="text-[11px] text-muted mt-0.5">{relativeTime(n.createdAt)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function Profile() {
  const { prefs, navigate } = useApp()
  const name = prefs?.studioName ?? 'My Studio'
  return (
    <Menu
      trigger={(toggle) => (
        <button onClick={toggle} className="h-[60px] pl-2.5 pr-4 rounded-2xl bg-card border border-line shadow-card flex items-center gap-3 hover:border-primary/30 transition-colors">
          <span className="size-11 rounded-full bg-sidebar text-white flex items-center justify-center"><UserRound className="size-5" /></span>
          <span className="text-left">
            <span className="block text-[15px] font-semibold text-fg leading-tight max-w-[150px] truncate">{name}</span>
            <span className="block text-[13px] text-fg-2">Local workspace</span>
          </span>
          <ChevronDown className="size-4 text-fg-2 ml-1" />
        </button>
      )}
      items={[
        { label: 'Studio profile & settings', icon: <Settings />, onSelect: () => navigate('settings') },
        { label: 'Help & Support', icon: <Info />, onSelect: () => navigate('help') }
      ]}
    />
  )
}
