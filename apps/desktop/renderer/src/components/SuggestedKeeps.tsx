import { Check, Sparkles, X } from 'lucide-react'
import { useState } from 'react'
import type { KeepSuggestion } from '@shared/types'
import { Button, Card, EmptyState, Modal } from './ui'
import { FIT, ZoomImage, type ZoomView } from './ZoomImage'
import { formatCount } from '../lib/format'
import { photoSources, thumbUrl } from '../lib/progress'

/**
 * "Suggested keeps": shots left out automatically that the user would probably keep too, learned from the shots they
 * kept besides the best one. Each is shown beside the kept shot of its group; Keep or Not this answers it (and teaches
 * the learner); clicking a photo opens both side by side with zoom.
 */
export function SuggestedKeeps({ projectId, items, examples, locked, onAnswer, onKeepAll }: {
  projectId: number; items: KeepSuggestion[] | null; examples: number; locked: boolean
  onAnswer: (s: KeepSuggestion, answer: 'keep' | 'no') => void; onKeepAll: () => void
}) {
  const [open, setOpen] = useState<KeepSuggestion | null>(null)
  if (!items) return <p className="text-[13px] text-muted">Learning from your choices…</p>
  if (!items.length) return (
    <Card className="p-6"><EmptyState icon={<Sparkles />} title="No suggestions right now"
      body={`Pixvani suggests shots you would probably keep too, learned from the ${formatCount(examples)} choices you made in similar-shot groups. As you keep or leave out more shots, it learns your taste.`} /></Card>
  )
  return (
    <div className="flex flex-col gap-3" data-testid="suggested-keeps">
      <Card className="px-4 py-3 flex items-center gap-3 text-[13px]">
        <Sparkles className="size-5 text-primary shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="font-semibold">{formatCount(items.length)} shot{items.length === 1 ? '' : 's'} you would probably keep too</div>
          <div className="text-[12px] text-fg-2">Learned from {formatCount(examples)} shots you kept or left out next to the best one of their group. Each Keep or Not this teaches it (Keep all keeps them without teaching it). Nothing is kept until you say so.</div>
        </div>
        <Button size="sm" disabled={locked} icon={<Check className="size-4" />} onClick={onKeepAll}>Keep all {formatCount(items.length)}</Button>
      </Card>
      {items.map((s) => (
        <Card key={s.imageId} className="p-3 flex items-center gap-3" data-testid="suggestion">
          {[{ id: s.bestId, name: s.bestFilename, tag: 'Kept' }, { id: s.imageId, name: s.filename, tag: 'Suggested' }].map((x) => (
            <button key={x.id} onClick={() => setOpen(s)} title="Open both side by side, with zoom" className="relative w-[200px] aspect-[3/2] rounded-thumb overflow-hidden bg-bg shrink-0 hover:ring-2 hover:ring-primary">
              <img src={thumbUrl(projectId, x.id)} alt={x.name} loading="lazy" className="size-full object-cover" />
              <span className={`absolute top-1 left-1 text-[10px] px-1.5 py-0.5 rounded ${x.tag === 'Kept' ? 'bg-success text-white' : 'bg-primary text-white'}`}>{x.tag}</span>
              <span className="absolute bottom-1 left-1 text-[10px] px-1.5 rounded bg-black/60 text-white">{x.name}</span>
            </button>
          ))}
          <div className="flex-1 min-w-0 text-[12px] text-fg-2">{s.reason}</div>
          <div className="flex flex-col gap-1.5 shrink-0">
            <Button size="sm" disabled={locked} icon={<Check className="size-4" />} onClick={() => onAnswer(s, 'keep')}>Keep</Button>
            <Button size="sm" variant="secondary" disabled={locked} icon={<X className="size-4" />} onClick={() => onAnswer(s, 'no')}>Not this</Button>
          </div>
        </Card>
      ))}
      {open && <SideBySide projectId={projectId} s={open} locked={locked} onClose={() => setOpen(null)} onAnswer={(a) => { onAnswer(open, a); setOpen(null) }} />}
    </div>
  )
}

function SideBySide({ projectId, s, locked, onClose, onAnswer }: { projectId: number; s: KeepSuggestion; locked: boolean; onClose: () => void; onAnswer: (a: 'keep' | 'no') => void }) {
  const [zoom, setZoom] = useState<ZoomView>(FIT)
  return (
    <Modal open onClose={onClose} width={1200} title="Keep this one too?">
      <div className="grid grid-cols-2 gap-2 h-[62vh]">
        {[{ id: s.bestId, name: s.bestFilename, tag: 'Kept' }, { id: s.imageId, name: s.filename, tag: 'Suggested' }].map((x, i) => (
          <figure key={x.id} className="m-0 flex flex-col min-h-0">
            <div className="relative flex-1 min-h-0 rounded-lg bg-black/90 overflow-hidden">
              <ZoomImage {...photoSources(projectId, x.id, x.name, true)} alt={x.name} view={zoom} onView={setZoom} keys={i === 1} />
            </div>
            <figcaption className="text-[12px] text-fg-2 mt-1"><strong>{x.tag}</strong> · {x.name}</figcaption>
          </figure>
        ))}
      </div>
      <p className="text-[12px] text-fg-2 mt-2">{s.reason} Zoom works on both: click, scroll or Z.</p>
      <div className="flex justify-end gap-2 mt-3">
        <Button variant="secondary" disabled={locked} icon={<X className="size-4" />} onClick={() => onAnswer('no')}>Not this</Button>
        <Button disabled={locked} icon={<Check className="size-4" />} onClick={() => onAnswer('keep')}>Keep</Button>
      </div>
    </Modal>
  )
}
