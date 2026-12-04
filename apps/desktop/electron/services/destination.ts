import { access, constants, readdir, stat, statfs } from 'node:fs/promises'
import type { DestinationValidation } from '@shared/types'
import { isWithin } from './paths'

export async function validateDestination(dest: string, sources: string[]): Promise<DestinationValidation> {
  const v: DestinationValidation = { path: dest, exists: false, writable: false, freeBytes: null, insideSource: false, containsSource: false, existingEntries: 0, problems: [], warnings: [] }
  try {
    const st = await stat(dest)
    v.exists = st.isDirectory()
    if (!v.exists) v.problems.push('The destination is not a folder.')
  } catch {
    v.problems.push('The destination folder does not exist.')
    return v
  }
  try { await access(dest, constants.W_OK); v.writable = true } catch { v.problems.push('Pixvani cannot write to this folder (read-only or no permission).') }
  try { const fs = await statfs(dest); v.freeBytes = fs.bavail * fs.bsize } catch { v.warnings.push('Could not determine free space on the destination drive.') }
  for (const s of sources) {
    if (isWithin(dest, s)) v.insideSource = true
    if (isWithin(s, dest)) v.containsSource = true
  }
  if (v.insideSource) v.problems.push('The destination is inside a source folder. Choose a separate folder so originals stay untouched.')
  if (v.containsSource) v.problems.push('A source folder is inside the destination. Choose a separate destination folder.')
  try {
    v.existingEntries = (await readdir(dest)).filter((n) => !n.startsWith('.')).length
    if (v.existingEntries > 0) v.warnings.push(`The folder already contains ${v.existingEntries} item(s). Existing files will never be overwritten; conflicting names get a suffix.`)
  } catch { /* already reported by access check */ }
  return v
}
