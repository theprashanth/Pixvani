import { FileText, HardDrive, Lock, ShieldCheck, Sparkles } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Header } from '../components/Header'
import { Card } from '../components/ui'

function Item({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <Card className="p-5 flex gap-4">
      <div className="size-11 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0 [&>svg]:size-5">{icon}</div>
      <div><h3 className="text-[15px] font-semibold mb-1">{title}</h3><div className="text-[13px] text-fg-2 space-y-1.5">{children}</div></div>
    </Card>
  )
}

export function Help() {
  const [legalError, setLegalError] = useState<string | null>(null)
  const LegalButton = ({ which, children }: { which: 'notices' | 'licences'; children: ReactNode }) => (
    <button type="button" className="px-3 py-1.5 rounded-lg border border-line bg-bg text-[13px] hover:bg-primary-soft focus-visible:outline-2 focus-visible:outline-primary"
      onClick={async () => { setLegalError(null); const r = await window.pixvani.app.openLegal(which); if (!r.ok) setLegalError(r.error) }}>
      {children}
    </button>
  )
  return (
    <div className="animate-page pb-8">
      <Header title="Help & Support" subtitle="How Pixvani keeps your memories safe" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Item icon={<ShieldCheck />} title="Your originals are never changed">
          <p>Pixvani only reads your source folders. It never moves, renames, compresses or deletes original photos. Selected photos are <em>copied</em> to the destination you choose.</p>
          <p>Removing a project removes Pixvani's records only.</p>
        </Item>
        <Item icon={<Lock />} title="100% local processing">
          <p>All analysis runs on this Mac. Photos, face data and file paths are never uploaded. No account or subscription is needed.</p>
        </Item>
        <Item icon={<HardDrive />} title="Using an external SSD or pendrive">
          <p>Plug in the drive — it appears under Connected Storage on the dashboard. Pixvani never scans a drive until you pick a folder on it.</p>
          <p>Thumbnails and the database are stored in Pixvani's own app folder, never on your photo drive.</p>
        </Item>
        <Item icon={<Sparkles />} title="About AI suggestions">
          <p>Pixvani suggests the best photo from repeated shots and flags uncertain groups for you. Suggestions can be wrong; every decision can be reviewed and changed.</p>
        </Item>
      </div>
      <Card className="p-5 mt-4">
        <h3 className="text-[15px] font-semibold mb-2">Keyboard shortcuts (review workspace)</h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[13px] text-fg-2">
          {[['← → ↑ ↓', 'Move'], ['Space', 'Preview'], ['P', 'Keep'], ['X', 'Leave out'], ['A', 'Automatic choice'], ['F', 'Favourite'], ['C', 'Compare (1 / 2 / 3 pick)'], ['Z', 'Zoom 100% / fit (or click)'], ['+ −', 'Zoom in / out'], ['1–5 · 0', 'Stars · no stars'], ['6–9', 'Colour label (again: remove)'], ['Esc', 'Close preview'], ['⌘ Z', 'Undo'], ['⇧ ⌘ Z', 'Redo']].map(([k, d]) => (
            <div key={k} className="flex items-center gap-2"><kbd className="px-2 py-0.5 rounded border border-line bg-bg font-mono text-[12px] text-fg">{k}</kbd>{d}</div>
          ))}
        </div>
        <p className="text-[12px] text-muted mt-3">In Selections → All photos. Nothing is ever deleted; leaving a photo out only excludes it from the selection.</p>
        <h4 className="text-[13px] font-semibold mt-4 mb-2">Group viewer (click a photo in a group)</h4>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[13px] text-fg-2">
          {[['← →', 'Next / previous shot'], ['Enter', 'Keep only this shot, next group'], ['P', 'Keep'], ['X', 'Leave out'], ['A', 'Automatic choice'], ['C', 'Compare, with what differs'], ['V', 'Compare with kept / previous shot'], ['F', 'Faces of every shot'], ['Z', 'Zoom 100% / fit (or click)'], ['+ −', 'Zoom in / out'], ['1–5 · 0', 'Stars · no stars'], ['6–9', 'Colour label'], ['Esc', 'Close']].map(([k, d]) => (
            <div key={k} className="flex items-center gap-2"><kbd className="px-2 py-0.5 rounded border border-line bg-bg font-mono text-[12px] text-fg">{k}</kbd>{d}</div>
          ))}
        </div>
      </Card>
      <Card className="p-5 mt-4">
        <h3 className="text-[15px] font-semibold mb-2 flex items-center gap-2"><FileText className="size-4" aria-hidden="true" />Licences &amp; open-source notices</h3>
        <p className="text-[13px] text-fg-2 mb-3">Pixvani is built with open-source software and AI models under commercial-friendly licences.</p>
        <div className="flex flex-wrap gap-2">
          <LegalButton which="notices">Third-party notices</LegalButton>
          <LegalButton which="licences">Licence review</LegalButton>
        </div>
        {legalError && <p role="alert" className="text-[12px] text-error mt-2">{legalError}</p>}
      </Card>
    </div>
  )
}
