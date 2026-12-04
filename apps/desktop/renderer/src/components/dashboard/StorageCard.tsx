import { FolderSearch, HardDrive, PlusCircle, RefreshCw, Usb } from 'lucide-react'
import { forwardRef, useState } from 'react'
import { useApp } from '../../stores/app'
import { api, call } from '../../services/api'
import { formatBytes } from '../../lib/format'
import { Card, SectionTitle } from '../ui'

export const StorageCard = forwardRef<HTMLDivElement>(function StorageCard(_props, ref) {
  const { volumes, refreshVolumes, navigate, toast } = useApp()
  const [refreshing, setRefreshing] = useState(false)

  const browse = async (mountPath: string, create: boolean) => {
    try {
      const p = await call(api().fs.pickFolder({ title: 'Select the folder with your photos', defaultPath: mountPath === '/' ? undefined : mountPath }))
      if (!p) return
      if (create) navigate('new-project', { sourcePath: p })
      else await call(api().fs.scanFolder(p, true)).then((s) => toast('info', `${s.photoCount.toLocaleString('en-IN')} supported photos (${formatBytes(s.totalBytes)}) found in ${p}`))
    } catch (e) { toast('error', (e as Error).message) }
  }

  return (
    <Card className="p-5" ref={ref}>
      <SectionTitle action={
        <button aria-label="Refresh drives" onClick={async () => { setRefreshing(true); await refreshVolumes().finally(() => setRefreshing(false)) }} className="p-2 rounded-lg text-fg-2 hover:bg-primary-soft hover:text-primary">
          <RefreshCw className={`size-4 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      }>Connected Storage</SectionTitle>
      <ul className="space-y-3">
        {volumes.map((v) => {
          const used = ((v.totalBytes - v.freeBytes) / v.totalBytes) * 100
          const Icon = v.isInternal ? HardDrive : Usb
          return (
            <li key={v.mountPath} className="rounded-xl border border-line p-4">
              <div className="flex items-center gap-3">
                <div className="size-10 rounded-lg bg-primary-soft text-primary flex items-center justify-center"><Icon className="size-5" /></div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-semibold truncate">{v.name}</span>
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-bg text-fg-2 border border-line">{v.isInternal ? 'Internal' : v.isRemovable ? 'Removable' : 'External'}</span>
                    {v.isReadOnly && <span className="text-[11px] px-1.5 py-0.5 rounded bg-warning-bg text-warning">Read-only</span>}
                    <span className="size-2 rounded-full bg-success" title="Connected" />
                  </div>
                  <div className="text-[12px] text-muted truncate" data-selectable>{v.mountPath}</div>
                </div>
                <div className="text-right text-[12px] text-fg-2 shrink-0">
                  <div><span className="font-semibold text-fg">{formatBytes(v.freeBytes)}</span> free</div>
                  <div>of {formatBytes(v.totalBytes, 0)}</div>
                </div>
              </div>
              <div className="mt-3 h-1.5 rounded-full bg-line overflow-hidden"><div className="h-full bg-gradient-to-r from-grad-start to-grad-end" style={{ width: `${used}%` }} /></div>
              <div className="flex gap-2 mt-3">
                <button onClick={() => void browse(v.mountPath, false)} className="h-8 px-3 rounded-lg border border-line text-[12px] font-medium flex items-center gap-1.5 hover:bg-primary-soft hover:text-primary"><FolderSearch className="size-3.5" />Browse Folder</button>
                <button onClick={() => void browse(v.mountPath, true)} className="h-8 px-3 rounded-lg border border-line text-[12px] font-medium flex items-center gap-1.5 hover:bg-primary-soft hover:text-primary"><PlusCircle className="size-3.5" />Create Project</button>
              </div>
            </li>
          )
        })}
        {volumes.filter((v) => !v.isInternal).length === 0 && (
          <li className="text-[13px] text-fg-2 rounded-xl border border-dashed border-line p-4 text-center">
            No external drive detected. Plug in your SSD or pendrive — it will appear here automatically.
          </li>
        )}
      </ul>
    </Card>
  )
})
