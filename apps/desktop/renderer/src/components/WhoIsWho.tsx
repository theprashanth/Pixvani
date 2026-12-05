import { Plus, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { PersonCluster, PersonLabel, ReferenceFace } from '@shared/types'
import { api, call } from '../services/api'
import { useApp } from '../stores/app'
import { cx, formatCount } from '../lib/format'

/** The roles a reference photo can name. Each slot may hold several photos (e.g. several family members). */
export const REF_SLOTS: { label: PersonLabel; title: string; hint: string }[] = [
  { label: 'bride', title: 'Bride', hint: '1–3 clear face photos' },
  { label: 'groom', title: 'Groom', hint: '1–3 clear face photos' },
  { label: 'family', title: 'Family', hint: 'group photos are fine' }
]

export const refUrl = (projectId: number, crop: string) => `pixvani-media://ref/${projectId}/${encodeURIComponent(crop)}`

export type PendingRefs = Partial<Record<PersonLabel, string[]>>

const base = (p: string) => p.split(/[\\/]/).pop() ?? p
/** Faces shown before "+N": a long family list would otherwise push the page down. */
const SHOWN = 8

/**
 * "Who's who": optional reference photos of the bride, groom and family. People found in the project whose faces
 * clearly match are labelled automatically; labels set by hand in the People panel always win.
 *
 * With a projectId the photos are added at once. Without one (New Project wizard) the chosen files are kept in
 * `pending` and added after the project is created.
 */
export function WhoIsWho({ projectId, pending, onPending, onChanged, disabled, people, renderPerson }: {
  projectId?: number; pending?: PendingRefs; onPending?: (p: PendingRefs) => void; onChanged?: () => void; disabled?: boolean
  /** People found in the project: those labelled by hand show in their slot too (renderPerson draws one). */
  people?: PersonCluster[]; renderPerson?: (p: PersonCluster) => ReactNode
}) {
  const toast = useApp((s) => s.toast)
  const [refs, setRefs] = useState<ReferenceFace[]>([])
  const [busy, setBusy] = useState<PersonLabel | null>(null)
  const [open, setOpen] = useState<PersonLabel | null>(null)

  const reload = async () => { if (projectId) setRefs(await call(api().references.list(projectId))) }
  useEffect(() => { void reload().catch((e) => toast('error', e.message)) }, [projectId]) // eslint-disable-line react-hooks/exhaustive-deps

  const add = async (label: PersonLabel) => {
    try {
      const paths = await call(api().references.pick())
      if (!paths.length) return
      if (!projectId) { onPending?.({ ...pending, [label]: [...(pending?.[label] ?? []), ...paths] }); return }
      setBusy(label)
      const r = await call(api().references.add(projectId, label, paths))
      for (const f of r.failed) toast('warning', `${f.name}: ${f.error}`)
      const faces = r.added > paths.length ? ` (${r.added} faces)` : ''
      const left = r.skipped ? ` ${r.skipped} face${r.skipped === 1 ? '' : 's'} left out because they match the bride or groom.` : ''
      if (r.added) toast('success', (r.matched ? `${r.matched} ${r.matched === 1 ? 'person' : 'people'} in this project matched to your reference photos${faces}.` : `Reference photo added${faces}. People are matched after face analysis.`) + left)
      await reload(); onChanged?.()
    } catch (e) { toast('error', (e as Error).message) } finally { setBusy(null) }
  }
  const remove = async (r: ReferenceFace) => {
    try { await call(api().references.remove(r.id)); await reload(); onChanged?.() } catch (e) { toast('error', (e as Error).message) }
  }

  // One grid like People: an add button per role, then every reference photo and hand-labelled person with their role.
  const tiles: { key: string; label: PersonLabel; node: ReactNode; remove?: () => void; title?: string }[] = []
  for (const sl of REF_SLOTS) {
    if (projectId) for (const r of refs.filter((x) => x.label === sl.label)) tiles.push({
      key: `r${r.id}`, label: sl.label, title: `Reference photo${r.sourceName ? `: ${r.sourceName}` : ''}`, remove: disabled ? undefined : () => void remove(r),
      node: r.cropPath ? <img src={refUrl(projectId, r.cropPath)} alt="" className="size-10 rounded-full object-cover" /> : <div className="size-10 rounded-full bg-bg" />
    })
    if (renderPerson) for (const p of people?.filter((x) => x.label === sl.label && x.labelSource === 'user') ?? []) tiles.push({ key: `p${p.id}`, label: sl.label, title: 'Marked by you in People', node: renderPerson(p) })
  }
  const all = open !== null, hidden = tiles.length - SHOWN
  // The bride and groom are one person each, even when face grouping found them in several groups: count their photos.
  const photos = (l: PersonLabel) => (people ?? []).filter((p) => p.label === l).reduce((n, p) => n + p.photoCount, 0)
  const family = (people ?? []).filter((p) => p.label === 'family').length
  const summary = people && projectId ? [
    photos('bride') ? `Bride in ${formatCount(photos('bride'))} photos` : null,
    photos('groom') ? `Groom in ${formatCount(photos('groom'))} photos` : null,
    family ? `${family} family member${family === 1 ? '' : 's'}` : null
  ].filter(Boolean).join(' · ') : ''
  const queuedAll = REF_SLOTS.flatMap((sl) => (pending?.[sl.label] ?? []).map((p, i) => ({ sl, p, i })))

  return (
    <div data-testid="who-is-who">
      {summary && <p className="text-[11px] text-fg-2 mb-1.5" data-testid="who-summary">{summary}</p>}
      <div className={cx('grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] gap-1.5', all && 'max-h-[220px] overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable]')}>
        {REF_SLOTS.map((sl) => (
          <div key={sl.label} className="min-w-0 flex flex-col items-center gap-0.5" title={sl.hint}>
            <button aria-label={`Add ${sl.title} photo`} disabled={disabled || busy !== null} onClick={() => void add(sl.label)}
              className="size-10 rounded-full border border-dashed border-line flex items-center justify-center text-muted hover:text-primary hover:border-primary disabled:opacity-50">
              {busy === sl.label ? <span className="size-3 rounded-full border-2 border-primary border-t-transparent animate-spin" /> : <Plus className="size-4" />}
            </button>
            <span className="text-[9px] text-muted">{sl.title}</span>
          </div>
        ))}
        {(all ? tiles : tiles.slice(0, SHOWN)).map((t) => (
          <div key={t.key} className="min-w-0 flex flex-col items-center gap-0.5 relative group" title={t.title}>
            {t.node}
            {t.remove && <button aria-label="Remove reference photo" onClick={t.remove} className="absolute -top-1 right-1 hidden group-hover:flex size-4 rounded-full bg-card border border-line items-center justify-center"><X className="size-3" /></button>}
            <span className="text-[9px] text-primary">{t.label}</span>
          </div>
        ))}
        {hidden > 0 && (
          <div className="min-w-0 flex flex-col items-center gap-0.5">
            <button onClick={() => setOpen(all ? null : 'family')} aria-label={all ? 'Show fewer' : `Show ${hidden} more`}
              className="size-10 rounded-full bg-bg text-[11px] font-medium text-fg-2 hover:text-primary">{all ? 'Less' : `+${hidden}`}</button>
          </div>
        )}
      </div>
      {queuedAll.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-2">
          {queuedAll.map(({ sl, p, i }) => (
            <span key={sl.label + i + p} className="text-[10px] px-1.5 py-0.5 rounded bg-bg flex items-center gap-1 max-w-full" title={p}>
              <span className="text-muted">{sl.title}:</span><span className="truncate">{base(p)}</span>
              <button aria-label="Remove" onClick={() => onPending?.({ ...pending, [sl.label]: (pending?.[sl.label] ?? []).filter((_, j) => j !== i) })}><X className="size-3" /></button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
