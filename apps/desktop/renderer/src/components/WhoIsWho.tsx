import { Plus, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { PersonCluster, PersonLabel, ReferenceFace } from '@shared/types'
import { api, call } from '../services/api'
import { useApp } from '../stores/app'

/** The roles a reference photo can name. Each slot may hold several photos (e.g. several family members). */
export const REF_SLOTS: { label: PersonLabel; title: string; hint: string }[] = [
  { label: 'bride', title: 'Bride', hint: '1–3 clear face photos' },
  { label: 'groom', title: 'Groom', hint: '1–3 clear face photos' },
  { label: 'family', title: 'Family', hint: 'group photos are fine' }
]

export const refUrl = (projectId: number, crop: string) => `pixvani-media://ref/${projectId}/${encodeURIComponent(crop)}`

export type PendingRefs = Partial<Record<PersonLabel, string[]>>

const base = (p: string) => p.split(/[\\/]/).pop() ?? p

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

  return (
    <div className="grid grid-cols-3 gap-2" data-testid="who-is-who">
      {REF_SLOTS.map((s) => {
        const mine = refs.filter((r) => r.label === s.label)
        const queued = pending?.[s.label] ?? []
        const byHand = people?.filter((p) => p.label === s.label && p.labelSource === 'user') ?? []
        // Everyone with this label: matched to a reference or marked by hand in People.
        const matched = people ? people.filter((p) => p.label === s.label).length : (mine[0]?.matchedPeople ?? 0)
        return (
          <div key={s.label} className="rounded-lg border border-line p-2 min-w-0">
            <div className="text-[12px] font-semibold">{s.title}</div>
            <div className="text-[10px] text-muted">{projectId && (mine.length || matched) ? `${matched} ${matched === 1 ? 'person' : 'people'}` : s.hint}</div>
            <div className="flex flex-wrap gap-1 mt-1.5">
              {projectId && mine.map((r) => (
                <div key={r.id} className="relative group" title={r.sourceName ?? ''}>
                  {r.cropPath ? <img src={refUrl(projectId, r.cropPath)} alt="" className="size-9 rounded-full object-cover" /> : <div className="size-9 rounded-full bg-bg" />}
                  {!disabled && <button aria-label="Remove reference photo" onClick={() => void remove(r)} className="absolute -top-1 -right-1 hidden group-hover:flex size-4 rounded-full bg-card border border-line items-center justify-center"><X className="size-3" /></button>}
                </div>
              ))}
              {renderPerson && byHand.map((p) => <div key={`p${p.id}`} title="Marked by you in People">{renderPerson(p)}</div>)}
              {queued.map((p, i) => (
                <span key={p + i} className="text-[10px] px-1.5 py-0.5 rounded bg-bg flex items-center gap-1 max-w-full" title={p}>
                  <span className="truncate">{base(p)}</span>
                  <button aria-label="Remove" onClick={() => onPending?.({ ...pending, [s.label]: queued.filter((_, j) => j !== i) })}><X className="size-3" /></button>
                </span>
              ))}
              <button aria-label={`Add ${s.title} photo`} disabled={disabled || busy !== null} onClick={() => void add(s.label)}
                className="size-9 rounded-full border border-dashed border-line flex items-center justify-center text-muted hover:text-primary hover:border-primary disabled:opacity-50">
                {busy === s.label ? <span className="size-3 rounded-full border-2 border-primary border-t-transparent animate-spin" /> : <Plus className="size-4" />}
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
