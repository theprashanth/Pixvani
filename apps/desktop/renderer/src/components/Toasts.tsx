import { CheckCircle2, Info, TriangleAlert, XCircle, X } from 'lucide-react'
import { useApp } from '../stores/app'
import { cx } from '../lib/format'

const icons = { info: Info, success: CheckCircle2, warning: TriangleAlert, error: XCircle }
const colors = { info: 'text-info', success: 'text-success', warning: 'text-warning', error: 'text-error' }

export function Toasts() {
  const toasts = useApp((s) => s.toasts)
  const dismiss = useApp((s) => s.dismissToast)
  return (
    <div className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2 w-[360px]" aria-live="polite">
      {toasts.map((t) => {
        const Icon = icons[t.level]
        return (
          <div key={t.id} className="animate-modal flex items-start gap-3 bg-card border border-line rounded-xl shadow-xl px-4 py-3">
            <Icon className={cx('size-5 shrink-0 mt-0.5', colors[t.level])} />
            <p className="flex-1 text-[13px] text-fg" data-selectable>{t.message}</p>
            <button aria-label="Dismiss" onClick={() => dismiss(t.id)} className="text-muted hover:text-fg"><X className="size-4" /></button>
          </div>
        )
      })}
    </div>
  )
}
