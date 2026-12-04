import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Loader2, X } from 'lucide-react'
import type { ProjectStatus } from '@shared/types'
import { cx } from '../lib/format'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline-light'
const variants: Record<Variant, string> = {
  primary: 'bg-gradient-to-r from-grad-start to-grad-end text-white shadow-sm hover:brightness-110 disabled:opacity-50',
  secondary: 'bg-card text-fg border border-line hover:bg-primary-soft hover:border-primary/30 disabled:opacity-50',
  ghost: 'text-fg-2 hover:bg-primary-soft hover:text-primary disabled:opacity-50',
  danger: 'bg-error text-white hover:brightness-110 disabled:opacity-50',
  'outline-light': 'border border-white/70 text-white hover:bg-white/10'
}

export function Button({ variant = 'primary', size = 'md', loading, icon, children, className, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md'; loading?: boolean; icon?: ReactNode }) {
  return (
    <button
      {...rest}
      disabled={rest.disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-btn font-semibold transition-all duration-150 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap',
        size === 'md' ? 'h-11 px-5 text-[14px]' : 'h-9 px-3.5 text-[13px]',
        variants[variant], className
      )}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  )
}

export function Card({ children, className, ...rest }: React.ComponentProps<'div'>) {
  return <div {...rest} className={cx('bg-card rounded-card border border-line shadow-card', className)}>{children}</div>
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between mb-4">
      <h2 className="text-[20px] font-[650] tracking-tight text-fg">{children}</h2>
      {action}
    </div>
  )
}

export const STATUS_META: Record<ProjectStatus, { label: string; cls: string }> = {
  not_started: { label: 'Not Started', cls: 'bg-bg text-fg-2 border-line' },
  scanning: { label: 'Scanning', cls: 'bg-info-bg text-info border-info/20' },
  analyzing: { label: 'Analyzing', cls: 'bg-info-bg text-info border-info/20' },
  paused: { label: 'Paused', cls: 'bg-warning-bg text-warning border-warning/20' },
  in_review: { label: 'In Review', cls: 'bg-primary-soft text-primary border-primary/20' },
  ready_to_export: { label: 'Ready to Export', cls: 'bg-primary-soft text-primary border-primary/20' },
  completed: { label: 'Completed', cls: 'bg-success-bg text-success border-success/20' },
  failed: { label: 'Failed', cls: 'bg-error-bg text-error border-error/20' },
  source_disconnected: { label: 'Source Disconnected', cls: 'bg-warning-bg text-warning border-warning/20' }
}

export function StatusBadge({ status }: { status: ProjectStatus }) {
  const m = STATUS_META[status]
  return <span className={cx('inline-flex items-center gap-1.5 h-7 px-3 rounded-full border text-[12px] font-medium', m.cls)}>
    <span className="size-1.5 rounded-full bg-current" />{m.label}
  </span>
}

export function Modal({ open, onClose, title, children, footer, width = 520 }:
  { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; width?: number }) {
  useEffect(() => {
    if (!open) return
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [open, onClose])
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="animate-modal bg-card rounded-card border border-line shadow-2xl max-h-[85vh] flex flex-col" style={{ width }} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 pt-5 pb-3">
          <h3 className="text-[17px] font-semibold">{title}</h3>
          <button aria-label="Close" onClick={onClose} className="p-1.5 rounded-lg text-muted hover:bg-bg hover:text-fg"><X className="size-4" /></button>
        </div>
        <div className="px-6 pb-4 overflow-auto text-fg-2">{children}</div>
        {footer && <div className="px-6 py-4 border-t border-line flex justify-end gap-3">{footer}</div>}
      </div>
    </div>,
    document.body
  )
}

export function ConfirmDialog({ open, title, body, confirmLabel, danger, onConfirm, onClose }:
  { open: boolean; title: string; body: ReactNode; confirmLabel: string; danger?: boolean; onConfirm: () => Promise<void> | void; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <Modal open={open} onClose={onClose} title={title} width={460} footer={<>
      <Button variant="secondary" onClick={onClose}>Cancel</Button>
      <Button variant={danger ? 'danger' : 'primary'} loading={busy} onClick={async () => { setBusy(true); try { await onConfirm(); onClose() } finally { setBusy(false) } }}>{confirmLabel}</Button>
    </>}>{body}</Modal>
  )
}

export interface MenuItem { label: string; icon?: ReactNode; onSelect: () => void; danger?: boolean; disabled?: boolean; hint?: string }

export function Menu({ trigger, items, align = 'right' }: { trigger: (open: () => void) => ReactNode; items: MenuItem[]; align?: 'left' | 'right' }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const h = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', h)
    window.addEventListener('keydown', k)
    return () => { document.removeEventListener('mousedown', h); window.removeEventListener('keydown', k) }
  }, [open])
  return (
    <div className="relative" ref={ref}>
      {trigger(() => setOpen((o) => !o))}
      {open && (
        <div role="menu" className={cx('animate-modal absolute z-40 mt-1 min-w-[220px] bg-card border border-line rounded-xl shadow-xl py-1.5', align === 'right' ? 'right-0' : 'left-0')}>
          {items.map((it) => (
            <button key={it.label} role="menuitem" disabled={it.disabled} title={it.hint}
              onClick={() => { setOpen(false); it.onSelect() }}
              className={cx('w-full flex items-center gap-2.5 px-3.5 py-2 text-left text-[13px] disabled:opacity-40 disabled:cursor-not-allowed',
                it.danger ? 'text-error hover:bg-error-bg' : 'text-fg hover:bg-primary-soft')}>
              {it.icon && <span className="size-4 [&>svg]:size-4 text-muted">{it.icon}</span>}
              <span className="flex-1">{it.label}</span>
              {it.hint && it.disabled && <span className="text-[11px] text-muted">{it.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function ProgressBar({ value, className }: { value: number; className?: string }) {
  return (
    <div className={cx('h-2 rounded-full bg-line overflow-hidden', className)}>
      <div className="h-full rounded-full bg-gradient-to-r from-grad-start to-grad-end transition-[width] duration-[250ms]" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  )
}

export function EmptyState({ icon, title, body, action }: { icon: ReactNode; title: string; body: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-6">
      <div className="size-14 rounded-2xl bg-primary-soft text-primary flex items-center justify-center mb-4 [&>svg]:size-7">{icon}</div>
      <h3 className="text-[15px] font-semibold text-fg mb-1">{title}</h3>
      <p className="text-[13px] text-fg-2 max-w-sm mb-4">{body}</p>
      {action}
    </div>
  )
}

export function Toggle({ checked, onChange, label, description }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string }) {
  return (
    <label className="flex items-start gap-3 cursor-pointer py-1.5">
      <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
        className={cx('mt-0.5 relative h-5 w-9 shrink-0 rounded-full transition-colors duration-150', checked ? 'bg-primary' : 'bg-line')}>
        <span className={cx('absolute left-0 top-0.5 size-4 rounded-full bg-white shadow transition-transform duration-150', checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
      </button>
      <span className="flex flex-col">
        <span className="text-[14px] text-fg">{label}</span>
        {description && <span className="text-[12px] text-muted">{description}</span>}
      </span>
    </label>
  )
}

export const inputCls = 'w-full h-11 px-3.5 rounded-btn border border-line bg-card text-fg text-[14px] placeholder:text-muted outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition'
