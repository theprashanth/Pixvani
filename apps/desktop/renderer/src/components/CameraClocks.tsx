import { Camera, Check, Pencil, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { CameraClock } from '@shared/types'
import { formatOffset, parseOffset } from '@shared/cameras'
import { api, call } from '../services/api'
import { useApp } from '../stores/app'
import { Card } from './ui'
import { formatCount } from '../lib/format'

const time = (iso: string | null) => (iso ? iso.slice(11, 16) : '—')
const day = (iso: string | null) => (iso ? iso.slice(0, 10) : '')

/**
 * Cameras of a project and their clocks. When a second shooter's clock was off, moments and similar-shot groups mix up;
 * entering the correction (added to that camera's times) fixes the order and regroups the project. The camera's own
 * times are kept, so a correction can always be changed or set back to 0.
 */
export function CameraClocks({ projectId, locked, onChanged }: { projectId: number; locked: boolean; onChanged: () => void }) {
  const toast = useApp((s) => s.toast)
  const [cams, setCams] = useState<CameraClock[] | null>(null)
  const [edit, setEdit] = useState<{ key: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    setCams(null); setEdit(null)
    call(api().cameras.list(projectId)).then((c) => { if (live) setCams(c) }).catch((e) => toast('error', (e as Error).message))
    return () => { live = false }
  }, [projectId, toast])
  if (!cams || !cams.length) return null

  // Two bodies of one model are told apart by serial number or file name prefix.
  const sameModel = (c: CameraClock) => cams.filter((x) => x.make?.toLowerCase() === c.make?.toLowerCase() && x.model === c.model).length > 1
  const name = (c: CameraClock) => {
    const base = [c.make && !c.model?.toLowerCase().startsWith(c.make.toLowerCase()) ? c.make[0] + c.make.slice(1).toLowerCase() : null, c.model].filter(Boolean).join(' ') || 'Unknown camera'
    return sameModel(c) ? `${base} · ${c.serial ? `#${c.serial.slice(-4)}` : `${c.prefix ?? '?'}…`}` : base
  }
  const multiDay = cams.some((c) => day(c.first) !== day(c.last)) || new Set(cams.map((c) => day(c.first))).size > 1
  const save = async (c: CameraClock, text: string) => {
    const s = parseOffset(text)
    if (s == null) { toast('error', 'Write the correction as +h:mm:ss, e.g. +0:03:20 or −1:00:00.'); return }
    setBusy(true)
    try {
      setCams(await call(api().cameras.setOffset(projectId, c.key, s)))
      setEdit(null)
      toast('success', s ? `${name(c)}: times corrected by ${formatOffset(s)}. Moments and groups were updated.` : `${name(c)}: back to the camera's own times.`)
      onChanged()
    } catch (e) { toast('error', (e as Error).message) } finally { setBusy(false) }
  }

  return (
    <Card className="p-4" data-testid="camera-clocks">
      <div className="flex items-center gap-2 text-[13px] font-semibold"><Camera className="size-4" />Cameras</div>
      <p className="text-[11px] text-muted mt-0.5 mb-2">{cams.length > 1 ? 'If a camera’s clock was off, enter the correction: moments and groups follow the corrected times.' : 'If the camera’s clock was off, enter the correction.'}</p>
      <div className="flex flex-col gap-2">
        {cams.map((c) => (
          <div key={c.key} className="rounded-lg border border-line p-2 text-[12px]" data-testid="camera">
            <div className="font-medium truncate" title={c.serial ? `Serial ${c.serial}` : c.prefix ? `Files ${c.prefix}…` : undefined}>{name(c)}</div>
            <div className="text-[11px] text-muted">{formatCount(c.photos)} photos · {multiDay && c.first ? `${day(c.first)} ` : ''}{time(c.first)}–{time(c.last)}</div>
            {edit?.key === c.key ? (
              <form className="flex items-center gap-1 mt-1.5" onSubmit={(e) => { e.preventDefault(); void save(c, edit.text) }}>
                <input autoFocus aria-label="Clock correction" placeholder="+h:mm:ss" value={edit.text} onChange={(e) => setEdit({ key: c.key, text: e.target.value })}
                  className="w-24 h-7 px-2 rounded border border-line bg-card text-[12px] font-mono" disabled={busy} />
                <button type="submit" aria-label="Save correction" disabled={busy} className="size-7 rounded hover:bg-bg flex items-center justify-center text-primary">
                  {busy ? <span className="size-3 rounded-full border-2 border-primary border-t-transparent animate-spin" /> : <Check className="size-4" />}</button>
                <button type="button" aria-label="Cancel" disabled={busy} onClick={() => setEdit(null)} className="size-7 rounded hover:bg-bg flex items-center justify-center text-muted"><X className="size-4" /></button>
              </form>
            ) : (
              <div className="flex items-center gap-1 mt-1">
                <span className={c.offsetS ? 'text-primary' : 'text-fg-2'}>{c.offsetS ? <>Corrected <span className="font-mono">{formatOffset(c.offsetS)}</span></> : 'Clock as recorded'}</span>
                <button aria-label={`Correct the clock of ${name(c)}`} disabled={locked} onClick={() => setEdit({ key: c.key, text: c.offsetS ? formatOffset(c.offsetS).replace('−', '-') : '' })}
                  className="ml-auto size-6 rounded hover:bg-bg flex items-center justify-center text-muted hover:text-primary disabled:opacity-40"><Pencil className="size-3.5" /></button>
              </div>
            )}
          </div>
        ))}
      </div>
    </Card>
  )
}
