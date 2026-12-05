import { execFile } from 'node:child_process'
import { access, constants, readdir, realpath, statfs } from 'node:fs/promises'
import { watch, type FSWatcher } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { StorageVolume } from '@shared/types'

type DiskInfo = { internal: boolean | null; removable: boolean | null; diskImage: boolean }
const diskutilCache = new Map<string, DiskInfo>()

function diskutilInfo(mount: string): Promise<DiskInfo> {
  const cached = diskutilCache.get(mount)
  if (cached) return Promise.resolve(cached)
  return new Promise((resolve) => {
    execFile('/usr/sbin/diskutil', ['info', '-plist', mount], { timeout: 4000 }, (err, stdout) => {
      if (err) return resolve({ internal: null, removable: null, diskImage: false })
      const flag = (key: string) => {
        const m = stdout.match(new RegExp(`<key>${key}</key>\\s*<(true|false)/>`))
        return m ? m[1] === 'true' : null
      }
      const removable = flag('RemovableMedia') === true || flag('Ejectable') === true ? true : flag('RemovableMedia') === false ? false : null
      // A mounted .dmg (an app installer, for example) is not a drive.
      const diskImage = /<key>BusProtocol<\/key>\s*<string>Disk Image<\/string>/.test(stdout)
      const out = { internal: flag('Internal'), removable, diskImage }
      diskutilCache.set(mount, out)
      resolve(out)
    })
  })
}

/**
 * Capacity as Finder shows it (macOS): total, and "available", which includes space macOS frees on its own when needed
 * (purgeable: caches, local snapshots). statfs alone reports only the immediately free part, so it reads lower than
 * Finder. One call for all volumes; null when unavailable (the statfs figures are used then).
 */
function finderCapacity(paths: string[]): Promise<Map<string, { total: number; free: number }>> {
  const out = new Map<string, { total: number; free: number }>()
  if (process.platform !== 'darwin' || !paths.length) return Promise.resolve(out)
  const script = `ObjC.import("Foundation"); var ps = ${JSON.stringify(paths)}; var res = {};
    ps.forEach(function (p) { var r = $.NSURL.fileURLWithPath(p).resourceValuesForKeysError(["NSURLVolumeAvailableCapacityForImportantUsageKey", "NSURLVolumeTotalCapacityKey"], null);
      if (r) res[p] = { free: ObjC.unwrap(r.objectForKey("NSURLVolumeAvailableCapacityForImportantUsageKey")), total: ObjC.unwrap(r.objectForKey("NSURLVolumeTotalCapacityKey")) }; });
    JSON.stringify(res)`
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], { timeout: 5000 }, (err, stdout) => {
      if (err) return resolve(out)
      try {
        for (const [p, v] of Object.entries(JSON.parse(stdout) as Record<string, { free?: number; total?: number }>)) {
          if (typeof v.free === 'number' && v.free > 0 && typeof v.total === 'number' && v.total > 0) out.set(p, { free: v.free, total: v.total })
        }
      } catch { /* keep statfs figures */ }
      resolve(out)
    })
  })
}

async function describe(name: string, mountPath: string, isRoot: boolean): Promise<(StorageVolume & { diskImage: boolean }) | null> {
  try {
    const fs = await statfs(mountPath)
    let readOnly = false
    try { await access(mountPath, constants.W_OK) } catch { readOnly = true }
    const info = process.platform === 'darwin' ? await diskutilInfo(mountPath) : { internal: null, removable: null, diskImage: false }
    return {
      name,
      mountPath,
      diskImage: info.diskImage,
      totalBytes: fs.blocks * fs.bsize,
      freeBytes: fs.bavail * fs.bsize,
      isInternal: isRoot || info.internal === true,
      isRemovable: info.removable,
      // The macOS system volume is read-only by design; user data lives on the writable data volume.
      isReadOnly: isRoot ? false : readOnly,
      connected: true
    }
  } catch {
    return null
  }
}

/** Lists accessible mounted volumes. Does not read or scan their contents. */
export async function listVolumes(): Promise<StorageVolume[]> {
  if (process.platform === 'darwin') {
    const out: (StorageVolume & { diskImage: boolean })[] = []
    let rootAdded = false
    let names: string[] = []
    try { names = await readdir('/Volumes') } catch { /* ignore */ }
    for (const name of names) {
      if (name.startsWith('.')) continue
      const p = path.join('/Volumes', name)
      let real = p
      try { real = await realpath(p) } catch { continue }
      const isRoot = real === '/'
      if (isRoot) rootAdded = true
      const v = await describe(name, isRoot ? os.homedir() : p, isRoot)
      if (v) { if (isRoot) v.mountPath = '/'; out.push(v) }
    }
    if (!rootAdded) {
      const v = await describe('Macintosh HD', os.homedir(), true)
      if (v) { v.mountPath = '/'; out.unshift(v) }
    }
    // Read-only disk images are installers (.dmg) and the like: not storage for photos or exports.
    const drives = out.filter((v) => !(v.diskImage && v.isReadOnly))
    const cap = await finderCapacity(drives.map((v) => v.mountPath))
    for (const v of drives) { const c = cap.get(v.mountPath); if (c) { v.freeBytes = c.free; v.totalBytes = c.total } }
    return drives.map(({ diskImage: _d, ...v }) => v).sort((a, b) => Number(b.isInternal) - Number(a.isInternal) || a.name.localeCompare(b.name))
  }
  const v = await describe(os.platform() === 'win32' ? 'Local Disk' : 'System', os.homedir(), true)
  return v ? [v] : []
}

/** Returns the volume mount path containing `p`, or null. */
export function volumeFor(p: string, volumes: StorageVolume[]): string | null {
  const ext = volumes.filter((v) => !v.isInternal).find((v) => p === v.mountPath || p.startsWith(v.mountPath + path.sep))
  return ext ? ext.mountPath : volumes.find((v) => v.isInternal)?.mountPath ?? null
}

/** Watches for drives being connected/disconnected (macOS: /Volumes). */
export function watchVolumes(onChange: () => void): () => void {
  if (process.platform !== 'darwin') return () => {}
  let timer: NodeJS.Timeout | null = null
  let w: FSWatcher | null = null
  try {
    w = watch('/Volumes', () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => { diskutilCache.clear(); onChange() }, 600)
    })
  } catch { /* watching unavailable; UI can refresh manually */ }
  return () => { if (timer) clearTimeout(timer); w?.close() }
}
