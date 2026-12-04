import { CircleCheck, CircleX, Download, FolderOpen, RefreshCw } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { QUALITY_PRESETS as WEIGHT_PRESETS, SELECTION_MODES } from '@shared/constants'
import type { AppInfo, CacheInfo, ModelInfo, ModelInstallProgress, QualityWeights, ThemePreference } from '@shared/types'
import { Header } from '../components/Header'
import { Button, Card, ConfirmDialog, Toggle, inputCls } from '../components/ui'
import { useApp } from '../stores/app'
import { api, call } from '../services/api'
import { cx, formatBytes, formatCount } from '../lib/format'

/** A weight as a share of all weights (display only; scoring uses the multipliers). Rounded shares may not sum to exactly 100. */
const weightShare = (w: QualityWeights, k: keyof QualityWeights) => {
  const total = (Object.keys(w) as (keyof QualityWeights)[]).reduce((t, key) => t + w[key], 0)
  return total > 0 ? Math.round((100 * w[k]) / total) : 0
}
const WEIGHT_LABELS: Record<keyof QualityWeights, string> = { eyes: 'Eyes open', faceSharpness: 'Face sharpness', sharpness: 'Overall sharpness', exposure: 'Exposure', noise: 'Noise', pose: 'Faces visible & facing camera', expression: 'Smiles' }

function Section({ title, children, note }: { title: string; children: ReactNode; note?: string }) {
  return (
    <Card className="p-6">
      <h2 className="text-[17px] font-semibold mb-1">{title}</h2>
      {note && <p className="text-[12px] text-muted mb-3">{note}</p>}
      <div className="mt-3 space-y-4">{children}</div>
    </Card>
  )
}
function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="grid grid-cols-[220px_1fr] items-center gap-4">
      <div><div className="text-[14px]">{label}</div>{hint && <div className="text-[12px] text-muted">{hint}</div>}</div>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

export function Settings() {
  const { prefs, updatePrefs, engine, toast } = useApp()
  const [info, setInfo] = useState<AppInfo | null>(null)
  const [studio, setStudio] = useState(prefs?.studioName ?? '')
  const [restarting, setRestarting] = useState(false)
  const [cache, setCache] = useState<CacheInfo | null>(null)
  const [clearing, setClearing] = useState(false)
  const [models, setModels] = useState<ModelInfo[] | null>(null)
  const [installing, setInstalling] = useState(false)
  const [dl, setDl] = useState<Record<string, ModelInstallProgress>>({})
  const [clearFaces, setClearFaces] = useState(false)
  useEffect(() => {
    call(api().app.info()).then(setInfo).catch(() => {}); call(api().cache.info()).then(setCache).catch(() => {})
    call(api().engine.models()).then(setModels).catch(() => {})
    return api().engine.onInstallProgress((p) => setDl((d) => ({ ...d, [p.modelId]: p })))
  }, [])
  const install = async () => {
    setInstalling(true); setDl({})
    try { setModels(await call(api().engine.installModels())) } catch (e) { toast('error', (e as Error).message); call(api().engine.models()).then(setModels).catch(() => {}) } finally { setInstalling(false) }
  }
  if (!prefs) return null

  const pickDefault = async (key: 'defaultSourceFolder' | 'defaultDestinationFolder') => {
    try {
      const p = await call(api().fs.pickFolder({ title: key === 'defaultSourceFolder' ? 'Default source folder' : 'Default destination folder', createDirectory: key === 'defaultDestinationFolder' }))
      if (p) await updatePrefs({ [key]: p })
    } catch (e) { toast('error', (e as Error).message) }
  }

  return (
    <div className="animate-page pb-8">
      <Header title="Settings" subtitle="Preferences are stored locally on this Mac" />
      <div className="flex flex-col gap-6 max-w-[960px]">
        <Section title="General">
          <Row label="Studio name" hint="Shown in the header">
            <input aria-label="Studio name" className={inputCls} value={studio} maxLength={60} onChange={(e) => setStudio(e.target.value)} onBlur={() => studio.trim() && studio !== prefs.studioName && void updatePrefs({ studioName: studio.trim() })} />
          </Row>
          <Row label="Theme">
            <div className="flex gap-2">
              {(['light', 'dark', 'system'] as ThemePreference[]).map((t) => (
                <button key={t} onClick={() => void updatePrefs({ theme: t })} className={cx('h-10 px-4 rounded-btn border text-[13px] capitalize', prefs.theme === t ? 'border-primary bg-primary-soft text-primary font-semibold' : 'border-line hover:border-primary/40')}>{t}</button>
              ))}
            </div>
          </Row>
          <Row label="Default selection mode">
            <select aria-label="Default selection mode" className={inputCls} value={prefs.defaultSelectionMode} onChange={(e) => void updatePrefs({ defaultSelectionMode: e.target.value as typeof prefs.defaultSelectionMode })}>
              {SELECTION_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </Row>
          {(['defaultSourceFolder', 'defaultDestinationFolder'] as const).map((k) => (
            <Row key={k} label={k === 'defaultSourceFolder' ? 'Default source folder' : 'Default destination folder'}>
              <div className="flex items-center gap-2">
                <span className="flex-1 truncate text-[13px] text-fg-2" title={prefs[k] ?? ''}>{prefs[k] ?? 'Not set'}</span>
                <Button size="sm" variant="secondary" icon={<FolderOpen className="size-4" />} onClick={() => void pickDefault(k)}>Choose…</Button>
                {prefs[k] && <Button size="sm" variant="ghost" onClick={() => void updatePrefs({ [k]: null })}>Clear</Button>}
              </div>
            </Row>
          ))}
          <Row label="Dashboard banner"><Toggle checked={prefs.showHero} onChange={(v) => void updatePrefs({ showHero: v })} label="Show welcome banner" /></Row>
          <Row label="Language"><span className="text-[13px] text-fg-2">English (more languages planned)</span></Row>
        </Section>

        <Section title="AI Engine" note="All analysis runs locally. No photo, face data or file path ever leaves this Mac.">
          <Row label="Status">
            <div className="flex items-center gap-3">
              <span className={cx('text-[13px] font-semibold capitalize', engine?.state === 'ready' ? 'text-success' : engine?.state === 'error' ? 'text-error' : 'text-warning')}>{engine?.state ?? 'unknown'}</span>
              <span className="text-[13px] text-fg-2 flex-1 truncate" title={engine?.message}>{engine?.message}</span>
              <Button size="sm" variant="secondary" loading={restarting} icon={<RefreshCw className="size-4" />} onClick={async () => { setRestarting(true); try { await call(api().engine.restart()) } catch (e) { toast('error', (e as Error).message) } finally { setRestarting(false) } }}>Restart</Button>
            </div>
          </Row>
          <Row label="Versions"><span className="text-[13px] text-fg-2">Engine {engine?.engineVersion ?? '—'} · Python {engine?.pythonVersion ?? '—'}</span></Row>
          <Row label="Capabilities">
            <div className="flex flex-wrap gap-2">
              {Object.entries(engine?.capabilities ?? {}).map(([k, ok]) => (
                <span key={k} className={cx('inline-flex items-center gap-1 text-[12px] px-2 py-1 rounded-full border', ok ? 'border-success/30 text-success bg-success-bg' : 'border-line text-muted')}>
                  {ok ? <CircleCheck className="size-3.5" /> : <CircleX className="size-3.5" />}{k.replace(/_/g, ' ')}
                </span>
              ))}
            </div>
          </Row>
          <Row label="AI models" hint="Face detection, face recognition, scene similarity and eye state">
            <div className="space-y-2" data-testid="models">
              {(models ?? []).map((m) => {
                const p = dl[m.id]
                return (
                  <div key={m.id} className="flex items-center gap-2 text-[13px]">
                    {m.installed ? <CircleCheck className="size-4 text-success" /> : <CircleX className="size-4 text-muted" />}
                    <span className="font-medium">{m.name}</span>
                    <span className="text-muted">{m.license} · {formatBytes(m.size)}</span>
                    <span className="flex-1" />
                    {p && !p.done && <span className="text-fg-2">{Math.round((p.received / p.total) * 100)}%</span>}
                    {p?.error && <span className="text-error">{p.error}</span>}
                    {!p && <span className={m.installed ? 'text-success' : 'text-fg-2'}>{m.installed ? 'Installed, verified' : 'Not installed'}</span>}
                  </div>
                )
              })}
              {models && models.some((m) => !m.installed) && (
                <div className="flex items-center gap-3 pt-1">
                  <Button size="sm" loading={installing} icon={<Download className="size-4" />} onClick={() => void install()}>
                    Install models ({formatBytes(models.filter((m) => !m.installed).reduce((t, m) => t + m.size, 0))})
                  </Button>
                  <span className="text-[12px] text-muted">Needs the internet once. Files are checked against pinned SHA-256 hashes; your photos never leave this Mac.</span>
                </div>
              )}
            </div>
          </Row>
          <Row label="Quality weights" hint="Share of each measured aspect when shots of the same people and moment are compared. Only differences between those shots count, so a share is how much an aspect matters, not a fixed part of the score. A photo is never dropped for one aspect.">
            <div className="space-y-2">
              <div className="flex gap-2">
                {(Object.keys(WEIGHT_PRESETS) as (keyof typeof WEIGHT_PRESETS)[]).map((k) => (
                  <Button key={k} size="sm" variant={JSON.stringify(prefs?.qualityWeights) === JSON.stringify(WEIGHT_PRESETS[k]) ? 'primary' : 'secondary'} onClick={() => void updatePrefs({ qualityWeights: WEIGHT_PRESETS[k] })}>{k === 'groupPhotos' ? 'Group photos' : k[0].toUpperCase() + k.slice(1)}</Button>
                ))}
              </div>
              {prefs && (Object.keys(WEIGHT_LABELS) as (keyof QualityWeights)[]).map((k) => (
                <label key={k} className="grid grid-cols-[150px_1fr_44px] items-center gap-3 text-[13px]">
                  <span className="text-fg-2">{WEIGHT_LABELS[k]}</span>
                  <input type="range" min={0} max={3} step={0.1} value={prefs.qualityWeights[k]} aria-label={WEIGHT_LABELS[k]}
                    onChange={(e) => void updatePrefs({ qualityWeights: { ...prefs.qualityWeights, [k]: Number(e.target.value) } })} />
                  <span className="font-medium text-right" title={`Multiplier ${prefs.qualityWeights[k].toFixed(1)}×`}>{weightShare(prefs.qualityWeights, k)}%</span>
                </label>
              ))}
            </div>
          </Row>
        </Section>

        <Section title="Storage & Privacy">
          <Row label="Database"><span className="text-[13px] text-fg-2 break-all" data-selectable>{info?.databasePath ?? '—'}</span></Row>
          <Row label="App data folder"><span className="text-[13px] text-fg-2 break-all" data-selectable>{info?.userDataPath ?? '—'}</span></Row>
          <Row label="Thumbnail cache" hint="Re-created when a project is rescanned">
            <div className="flex items-center gap-3">
              <span className="flex-1 text-[13px] text-fg-2">{cache ? `${formatCount(cache.thumbnailCount)} thumbnails · ${formatBytes(cache.thumbnailBytes)}` : '—'}</span>
              <Button size="sm" variant="secondary" disabled={!cache?.thumbnailCount} onClick={() => setClearing(true)}>Clear Thumbnails</Button>
            </div>
          </Row>
          <Row label="AI & face data" hint="Face boxes, face and scene embeddings, anonymous people">
            <div className="flex items-center gap-3">
              <span className="flex-1 text-[13px] text-fg-2">Stored only in Pixvani's local database. People are never named automatically.</span>
              <Button size="sm" variant="secondary" onClick={() => setClearFaces(true)}>Clear facial data</Button>
            </div>
          </Row>
        </Section>

        <ConfirmDialog open={clearing} onClose={() => setClearing(false)} title="Clear thumbnail cache?" confirmLabel="Clear Thumbnails"
          body={<p className="text-[14px]">Deletes Pixvani's cached thumbnails only. Original photos are not touched. Rescan a project to rebuild its thumbnails.</p>}
          onConfirm={async () => { try { setCache(await call(api().cache.clearThumbnails())) } catch (e) { toast('error', (e as Error).message) } }} />

        <ConfirmDialog open={clearFaces} onClose={() => setClearFaces(false)} title="Clear facial data for all projects?" confirmLabel="Clear facial data" danger
          body={<p className="text-[14px]">Permanently deletes every detected face, face and scene embedding and person cluster (with your labels) from Pixvani's database. Photos, groups and your review decisions are kept. Run AI processing again to rebuild face-aware grouping.</p>}
          onConfirm={async () => { try { const r = await call(api().faces.clear()); toast('success', `Deleted ${formatCount(r.deleted)} face record(s).`) } catch (e) { toast('error', (e as Error).message) } }} />

        <Section title="About">
          <Row label="Pixvani"><span className="text-[13px]">Version {info?.version ?? '—'} — Your Moments. Your Choice.</span></Row>
          <Row label="Runtime"><span className="text-[13px] text-fg-2">Electron {info?.electron} · Node {info?.node} · SQLite {info?.sqlite} · {info?.platform}/{info?.arch}</span></Row>
          <Row label="Open-source"><span className="text-[13px] text-fg-2">Electron, React, Vite, Tailwind CSS, Zustand, Lucide (ISC), Zod, Inter (OFL), NumPy, OpenCV, Pillow, rawpy/LibRaw (CDDL), ONNX Runtime (MIT), MediaPipe (Apache-2.0); HEIC is decoded by macOS. Models: YuNet (MIT), SFace (Apache-2.0), DINOv2 (Apache-2.0), MediaPipe Face Landmarker (Apache-2.0). Full notices: docs/LICENCES.md.</span></Row>
        </Section>
      </div>
    </div>
  )
}
