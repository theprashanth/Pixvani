import { execFile } from 'node:child_process'
import { access, constants, readdir, realpath, statfs } from 'node:fs/promises'
import { watch, type FSWatcher } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { StorageVolume } from '@shared/types'

const diskutilCache = new Map<string, { internal: boolean | null; removable: boolean | null }>()

function diskutilInfo(mount: string): Promise<{ internal: boolean | null; removable: boolean | null }> {
  const cached = diskutilCache.get(mount)
  if (cached) return Promise.resolve(cached)
  return new Promise((resolve) => {
    execFile('/usr/sbin/diskutil', ['info', '-plist', mount], { timeout: 4000 }, (err, stdout) => {
      if (err) return resolve({ internal: null, removable: null })
      const flag = (key: string) => {
        const m = stdout.match(new RegExp(`<key>${key}</key>\\s*<(true|false)/>`))
        return m ? m[1] === 'true' : null
      }
      const removable = flag('RemovableMedia') === true || flag('Ejectable') === true ? true : flag('RemovableMedia') === false ? false : null
      const out = { internal: flag('Internal'), removable }
      diskutilCache.set(mount, out)
      resolve(out)
    })
  })
}

async function describe(name: string, mountPath: string, isRoot: boolean): Promise<StorageVolume | null> {
  try {
    const fs = await statfs(mountPath)
    let readOnly = false
    try { await access(mountPath, constants.W_OK) } catch { readOnly = true }
    const info = process.platform === 'darwin' ? await diskutilInfo(mountPath) : { internal: null, removable: null }
    return {
      name,
      mountPath,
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
    const out: StorageVolume[] = []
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
    return out.sort((a, b) => Number(b.isInternal) - Number(a.isInternal) || a.name.localeCompare(b.name))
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
