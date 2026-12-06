import { BROWSER_IMAGE, RAW_IMAGE } from '@shared/constants'
import type { ProcessingProgress, ProjectStatus } from '@shared/types'

/** Projects that have been analysed and can be reviewed in Selections. */
export const isReviewable = (s: ProjectStatus) => s === 'in_review' || s === 'ready_to_export' || s === 'completed'
/** Where a project opens: Selections once analysed, else AI Processing. */
export const projectHome = (s: ProjectStatus) => (isReviewable(s) ? 'selections' as const : 'processing' as const)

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
  checking: 'Checking sources', discovery: 'Discovering photos', metadata: 'Reading metadata & thumbnails', fingerprints: 'Fingerprinting for duplicates', faces: 'Detecting faces & people', quality: 'Measuring sharpness, exposure & eyes', people: 'Recognising people in photos with faces', grouping: 'Grouping duplicates & similar shots', done: 'Analysis complete'
}

/** Project statuses from which processing can be (re)started or resumed. */
export const canStart = (s: ProjectStatus) => ['not_started', 'paused', 'failed', 'source_disconnected'].includes(s)
export const startLabel = (s: ProjectStatus) => (s === 'paused' || s === 'source_disconnected' || s === 'failed' ? 'Resume Scan' : 'Start Scan')

export const thumbUrl = (projectId: number, imageId: number) => `pixvani-media://thumb/${projectId}/${imageId}.jpg`

/**
 * What the viewer loads for a photo, in order: the thumbnail at once, then `full`, then (only once zoomed in) `zoom`.
 * JPEG/PNG/WebP: the original. RAW: the camera's preview inside the file (fast), then the RAW developed at full size.
 * HEIC/TIFF: the thumbnail only.
 */
export function photoSources(projectId: number, imageId: number, filename: string, hasThumb: boolean): { thumbSrc?: string; fullSrc?: string; zoomSrc?: string } {
  const thumbSrc = hasThumb ? thumbUrl(projectId, imageId) : undefined
  if (BROWSER_IMAGE.test(filename)) return { thumbSrc, fullSrc: `pixvani-media://orig/${imageId}` }
  if (RAW_IMAGE.test(filename)) return { thumbSrc, fullSrc: `pixvani-media://preview/${imageId}`, zoomSrc: `pixvani-media://orig/${imageId}` }
  return { thumbSrc }
}
