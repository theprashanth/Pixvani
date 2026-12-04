import type { ProcessingProgress, ProjectStatus } from '@shared/types'

export const isRunning = (p: ProcessingProgress | null) => !!p && (p.state === 'running' || p.state === 'pausing' || p.state === 'cancelling')

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms)) return '—'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

export const STAGE_LABEL: Record<ProcessingProgress['stage'], string> = {
  checking: 'Checking sources', discovery: 'Discovering photos', metadata: 'Reading metadata & thumbnails', fingerprints: 'Fingerprinting for duplicates', faces: 'Detecting faces & people', quality: 'Measuring sharpness, exposure & eyes', grouping: 'Grouping duplicates & similar shots', done: 'Analysis complete'
}

/** Project statuses from which processing can be (re)started or resumed. */
export const canStart = (s: ProjectStatus) => ['not_started', 'paused', 'failed', 'source_disconnected'].includes(s)
export const startLabel = (s: ProjectStatus) => (s === 'paused' || s === 'source_disconnected' || s === 'failed' ? 'Resume Scan' : 'Start Scan')

export const thumbUrl = (projectId: number, imageId: number) => `pixvani-media://thumb/${projectId}/${imageId}.jpg`
