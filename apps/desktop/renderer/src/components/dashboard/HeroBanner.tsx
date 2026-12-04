import { CircleCheck, EyeOff, ImagePlus, PlayCircle, Plus } from 'lucide-react'
import { useState } from 'react'
import { useApp } from '../../stores/app'
import { api, call } from '../../services/api'
import { Button, Menu, Modal } from '../ui'

const FEATURES = ['Remove duplicates', 'Group similar photos', 'Pick the best shots', 'Review & adjust', 'Export selected photos']

export function HeroBanner() {
  const { prefs, navigate, updatePrefs, setPrefs, toast } = useApp()
  const [howOpen, setHowOpen] = useState(false)
  const hero = prefs?.heroImagePath

  const chooseImage = async () => {
    try { const p = await call(api().preferences.chooseHeroImage()); if (p) setPrefs(p) } catch (e) { toast('error', (e as Error).message) }
  }
  const clearImage = async () => {
    try { setPrefs(await call(api().preferences.clearHeroImage())) } catch (e) { toast('error', (e as Error).message) }
  }

  return (
    <section className="relative h-[244px] rounded-card overflow-hidden shadow-card group" aria-label="Welcome banner">
      {/* Background: user-provided photo, or a licence-free warm bokeh composition. */}
      {hero ? (
        <img src={`pixvani-media://local/${encodeURIComponent(hero)}`} alt="" className="absolute inset-0 size-full object-cover" />
      ) : (
        <div className="absolute inset-0" style={{
          background: `radial-gradient(circle at 58% 30%, rgba(255,196,120,.55) 0 3%, transparent 9%),
            radial-gradient(circle at 70% 20%, rgba(255,210,150,.5) 0 2%, transparent 7%),
            radial-gradient(circle at 80% 62%, rgba(255,170,90,.45) 0 3%, transparent 10%),
            radial-gradient(circle at 48% 75%, rgba(255,140,80,.35) 0 4%, transparent 12%),
            radial-gradient(circle at 64% 50%, rgba(190,40,60,.55), transparent 45%),
            radial-gradient(circle at 90% 30%, rgba(255,190,110,.4) 0 2%, transparent 6%),
            linear-gradient(115deg, #2a0f0c 0%, #5a1f17 40%, #8a3b1d 65%, #3a1410 100%)` }} />
      )}
      <div className="absolute inset-0 bg-gradient-to-r from-[#1b0d0a]/90 via-[#1b0d0a]/55 to-[#1b0d0a]/20" />

      <div className="relative h-full flex items-center justify-between gap-6 px-10">
        <div className="max-w-[460px]">
          <h2 className="text-white text-[32px] font-bold leading-[1.15] tracking-tight">Turn Thousands of Photos into the Best Memories</h2>
          <p className="text-white/85 text-[16px] mt-3 leading-snug">AI-powered photo selection, intelligent grouping and effortless culling.</p>
          <div className="flex gap-4 mt-6">
            <Button icon={<Plus className="size-4" />} onClick={() => navigate('new-project')}>New Project</Button>
            <Button variant="outline-light" icon={<PlayCircle className="size-4" />} onClick={() => setHowOpen(true)}>How It Works</Button>
          </div>
        </div>
        <ul className="hidden xl:flex flex-col gap-3.5 bg-black/30 backdrop-blur-sm rounded-2xl px-6 py-5 border border-white/10">
          {FEATURES.map((f) => (
            <li key={f} className="flex items-center gap-3 text-white text-[14px]"><CircleCheck className="size-5 text-white/90 stroke-[1.5]" />{f}</li>
          ))}
        </ul>
      </div>

      <div className="absolute top-3 right-3 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
        <Menu items={[
          { label: hero ? 'Change banner photo…' : 'Use my own banner photo…', icon: <ImagePlus />, onSelect: () => void chooseImage() },
          ...(hero ? [{ label: 'Remove banner photo', icon: <ImagePlus />, onSelect: () => void clearImage() }] : []),
          { label: 'Hide banner', icon: <EyeOff />, onSelect: () => void updatePrefs({ showHero: false }) }
        ]} trigger={(t) => (
          <button onClick={t} className="h-8 px-3 rounded-lg bg-black/40 text-white text-[12px] backdrop-blur hover:bg-black/60">Customize</button>
        )} />
      </div>

      <Modal open={howOpen} onClose={() => setHowOpen(false)} title="How Pixvani works" width={560}
        footer={<Button onClick={() => { setHowOpen(false); navigate('new-project') }}>Create a Project</Button>}>
        <ol className="space-y-3 text-[14px] list-decimal pl-5">
          <li><strong className="text-fg">Choose your photos.</strong> Connect an SSD or pendrive and pick the folder with your wedding photos.</li>
          <li><strong className="text-fg">Choose a destination.</strong> A separate folder where your selected originals will be copied.</li>
          <li><strong className="text-fg">Pixvani analyses locally.</strong> Exact duplicates, repeated shots of the same people and pose, and photo quality (eyes, sharpness, blur, exposure) — all on this Mac. Nothing is uploaded.</li>
          <li><strong className="text-fg">Review.</strong> One best photo is suggested per confident group. Unique moments are kept; uncertain groups are flagged for you.</li>
          <li><strong className="text-fg">Export.</strong> Selected originals are copied unchanged and verified. Your source photos are never modified, moved or deleted.</li>
        </ol>
        <p className="mt-4 text-[12px] text-muted">AI suggestions can be wrong — you always have the final say.</p>
      </Modal>
    </section>
  )
}
