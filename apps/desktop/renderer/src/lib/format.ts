/** Sizes in decimal units (1 GB = 1,000,000,000 bytes), as Finder shows them, so the numbers match the Mac's own. */
export function formatBytes(bytes: number | null | undefined, digits = 1): string {
  if (bytes == null || !Number.isFinite(bytes)) return '—'
  if (bytes < 1000) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB', 'PB']
  let v = bytes / 1000
  let i = 0
  while (v >= 999.95 && i < units.length - 1) { v /= 1000; i++ }
  return `${v.toFixed(v >= 100 ? 0 : digits)} ${units[i]}`
}

/** Indian digit grouping (e.g. 1,28,460) to match the product's primary market. */
export const formatCount = (n: number | null | undefined) => (n == null ? '—' : n.toLocaleString('en-IN'))

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

export function relativeTime(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return formatDate(iso)
}

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')
