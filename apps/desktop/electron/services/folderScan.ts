import { opendir, stat } from 'node:fs/promises'
import path from 'node:path'
import { ALL_SUPPORTED_EXTENSIONS } from '@shared/constants'
import type { FolderScanSummary } from '@shared/types'
import { isWithin } from './paths'

const SKIP_DIRS = new Set(['.Trashes', '.Spotlight-V100', '.fseventsd', '.TemporaryItems', '.DocumentRevisions-V100', '$RECYCLE.BIN', 'System Volume Information'])
const SUPPORTED = new Set(ALL_SUPPORTED_EXTENSIONS)
/** Extensions we silently ignore rather than reporting as unsupported photos (sidecars, system files). */
const IGNORED_EXT = new Set(['.xmp', '.ds_store', '.thm', '.lrv', '.db', '.ini'])

export interface ScanOptions {
  recursive: boolean
  exclude?: string[]
  maxFiles?: number
  signal?: AbortSignal
}

/**
 * Counts supported photographs under `root` without reading file contents.
 * Does not follow symbolic links (prevents loops and escapes); tracks visited dev:ino pairs as a second guard.
 */
export async function scanFolder(root: string, opts: ScanOptions): Promise<FolderScanSummary> {
  return walkPhotos(root, opts)
}

export interface WalkedFile { absPath: string; relPath: string; sizeBytes: number; mtimeMs: number }

/** Walks `root`, calling `onFile` for each supported photo (awaited, so callers can batch/backpressure). */
export async function walkPhotos(root: string, opts: ScanOptions, onFile?: (f: WalkedFile) => Promise<void> | void): Promise<FolderScanSummary> {
  const summary: FolderScanSummary = { path: root, photoCount: 0, totalBytes: 0, formats: {}, unsupportedCount: 0, skippedDirectories: 0, errors: [], truncated: false }
  const visited = new Set<string>()
  const exclude = opts.exclude ?? []
  const maxFiles = opts.maxFiles ?? Number.POSITIVE_INFINITY
  const stack = [root]
  const pushError = (msg: string) => { if (summary.errors.length < 25) summary.errors.push(msg) }

  while (stack.length > 0) {
    if (opts.signal?.aborted) throw new Error('Scan cancelled')
    const dir = stack.pop()!
    try {
      const st = await stat(dir)
      const key = `${st.dev}:${st.ino}`
      if (visited.has(key)) { summary.skippedDirectories++; continue }
      visited.add(key)
    } catch (e) {
      pushError(`${dir}: ${(e as Error).message}`)
      continue
    }
    let handle
    try {
      handle = await opendir(dir)
    } catch (e) {
      summary.skippedDirectories++
      pushError(`${dir}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`)
      continue
    }
    for await (const entry of handle) {
      const name = entry.name
      if (name.startsWith('._')) continue // AppleDouble metadata files on exFAT/FAT drives
      const full = path.join(dir, name)
      if (entry.isSymbolicLink()) { if (!entry.isFile()) summary.skippedDirectories++; continue }
      if (entry.isDirectory()) {
        if (!opts.recursive) continue
        if (name.startsWith('.') || SKIP_DIRS.has(name)) continue
        if (exclude.some((x) => isWithin(full, x))) { summary.skippedDirectories++; continue }
        stack.push(full)
        continue
      }
      if (!entry.isFile()) continue
      const ext = path.extname(name).toLowerCase()
      if (name.startsWith('.')) continue
      if (!SUPPORTED.has(ext)) {
        if (ext && !IGNORED_EXT.has(ext)) summary.unsupportedCount++
        continue
      }
      if (summary.photoCount >= maxFiles) { summary.truncated = true; continue }
      try {
        const st = await stat(full)
        summary.photoCount++
        summary.totalBytes += st.size
        summary.formats[ext.slice(1)] = (summary.formats[ext.slice(1)] ?? 0) + 1
        if (onFile) await onFile({ absPath: full, relPath: path.relative(root, full), sizeBytes: st.size, mtimeMs: st.mtimeMs })
      } catch (e) {
        pushError(`${full}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`)
      }
    }
  }
  return summary
}
