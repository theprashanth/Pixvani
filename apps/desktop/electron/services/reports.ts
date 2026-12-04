/**
 * Phase 8 reports, written beside the exported photos: every photo of the project with its decision, the reason,
 * its group and score, and where it was copied (or why not). CSV for spreadsheets, a self-contained HTML page to
 * read or send (text only, no photos embedded).
 */
import type { Db } from '../../../../database/connection'
import { listReviewPhotos } from '../../../../database/repositories/selection'
import { exportRows, getExport } from '../../../../database/repositories/exports'

export interface ReportRow {
  file: string; path: string; captured: string; decision: string; byYou: boolean; review: boolean; reason: string
  group: string; score: string; favourite: boolean; exported: string; exportedAs: string; lightroom: string; sha256: string; error: string
}
export interface Report {
  generatedAt: string; folder: string; mode: string
  totals: { photos: number; kept: number; leftOut: number; undecided: number; copied: number; skipped: number; failed: number; bytes: number }
  rows: ReportRow[]
}

export function buildReport(db: Db, projectId: number, exportId: number): Report {
  const ex = getExport(db, exportId)!
  const xr = exportRows(db, exportId)
  const rel = new Map((db.prepare('SELECT id, rel_path p FROM images WHERE project_id = ?').all(projectId) as { id: number; p: string }[]).map((r) => [r.id, r.p]))
  const photos = listReviewPhotos(db, projectId)
  const rows: ReportRow[] = photos.map((p) => {
    const x = xr.get(p.imageId)
    return {
      file: p.filename, path: rel.get(p.imageId) ?? '', captured: p.captureTime ?? '',
      decision: p.selection.decision === 'keep' ? 'kept' : p.selection.decision === 'reject' ? 'left out' : 'undecided',
      byYou: !p.selection.auto, review: p.selection.review, reason: p.selection.reason,
      group: p.groupId != null ? `${p.groupKind} #${p.groupId} (${p.groupSize})` : '', score: p.score != null ? String(p.score) : '', favourite: p.favourite,
      exported: x ? (x.status === 'copied' ? 'copied' : x.status === 'skipped' ? 'already there' : x.status) : '', exportedAs: x?.finalRel ?? '', lightroom: lightroomCell(x?.meta ?? null), sha256: x?.sha256 ?? '', error: x?.error ?? ''
    }
  })
  const n = (f: (r: ReportRow) => boolean) => rows.filter(f).length
  return {
    generatedAt: new Date().toISOString(), folder: ex.folder, mode: ex.mode,
    totals: { photos: rows.length, kept: n((r) => r.decision === 'kept'), leftOut: n((r) => r.decision === 'left out'), undecided: n((r) => r.decision === 'undecided'),
      copied: n((r) => r.exported === 'copied'), skipped: n((r) => r.exported === 'already there'), failed: n((r) => r.exported === 'failed'), bytes: ex.totalBytes },
    rows
  }
}

/** export_items.meta → report text. */
export function lightroomCell(meta: string | null): string {
  if (!meta || meta === 'none') return ''
  if (meta === 'sidecar') return '.xmp sidecar'
  if (meta === 'embedded') return 'in the JPEG copy'
  return meta.startsWith('skipped: ') ? `not written: ${meta.slice(9)}` : meta
}

const HEAD: [keyof ReportRow, string][] = [['file', 'File'], ['path', 'Source path'], ['captured', 'Captured'], ['decision', 'Decision'], ['byYou', 'Chosen by you'], ['review', 'Worth a check'],
  ['reason', 'Reason'], ['group', 'Group'], ['score', 'Quality in group'], ['favourite', 'Favourite'], ['exported', 'Export'], ['exportedAs', 'Exported as'], ['lightroom', 'Lightroom metadata'], ['sha256', 'SHA-256'], ['error', 'Error']]

const cell = (v: unknown) => (typeof v === 'boolean' ? (v ? 'yes' : '') : String(v ?? ''))

export function reportCsv(r: Report): string {
  const q = (s: string) => (/[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s) // also guards against spreadsheet formulas
  return '﻿' + [HEAD.map(([, h]) => h).join(','), ...r.rows.map((row) => HEAD.map(([k]) => q(cell(row[k]))).join(','))].join('\r\n') + '\r\n'
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export function reportHtml(r: Report, projectName: string): string {
  const t = r.totals
  const gb = (b: number) => `${(b / 1e9).toFixed(1)} GB`
  const stat = (label: string, v: string | number) => `<div class="s"><b>${esc(String(v))}</b><span>${esc(label)}</span></div>`
  const rows = r.rows.map((row) => `<tr class="${row.decision === 'kept' ? 'k' : row.decision === 'left out' ? 'o' : 'u'}">${HEAD.filter(([k]) => k !== 'sha256').map(([k]) => `<td>${esc(cell(row[k]))}</td>`).join('')}</tr>`).join('\n')
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(projectName)} – Pixvani report</title><style>
body{font:14px system-ui,-apple-system,sans-serif;margin:32px;color:#1d1b26}h1{margin:0 0 4px}p{color:#666;margin:0 0 20px}
.st{display:flex;gap:12px;flex-wrap:wrap;margin-bottom:24px}.s{border:1px solid #e4e2ee;border-radius:12px;padding:12px 16px;min-width:110px}.s b{display:block;font-size:22px}.s span{color:#666;font-size:12px}
input{padding:8px 12px;border:1px solid #ccc;border-radius:8px;width:320px;margin-bottom:12px}
table{border-collapse:collapse;width:100%;font-size:12px}th,td{border-bottom:1px solid #eee;padding:6px 8px;text-align:left;vertical-align:top}th{position:sticky;top:0;background:#f7f6fb}
tr.o td{color:#888}tr.u td:nth-child(4){color:#b26a00}tr.k td:nth-child(4){color:#18794e;font-weight:600}
</style></head><body>
<h1>${esc(projectName)}</h1><p>Pixvani selection report · ${esc(r.generatedAt.slice(0, 16).replace('T', ' '))} UTC · mode: ${esc(r.mode)} · exported to ${esc(r.folder)}</p>
<div class="st">${stat('photos analysed', t.photos)}${stat('kept', t.kept)}${stat('left out', t.leftOut)}${t.undecided ? stat('undecided', t.undecided) : ''}${stat('copied', t.copied)}${t.skipped ? stat('already in folder', t.skipped) : ''}${stat('could not be copied', t.failed)}${stat('exported size', gb(t.bytes))}</div>
<p>Nothing was deleted or changed in the source folders. Every copy was checked against its original (SHA-256 of the original; listed in the CSV report). A JPEG copy with Lightroom metadata differs from its original only by its XMP block: with that block put back as it was, it matches the original's SHA-256.</p>
<input id="q" placeholder="Filter by file, decision or reason…" oninput="for(const tr of document.querySelectorAll('tbody tr'))tr.hidden=!tr.textContent.toLowerCase().includes(this.value.toLowerCase())">
<table><thead><tr>${HEAD.filter(([k]) => k !== 'sha256').map(([, h]) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>
${rows}
</tbody></table></body></html>
`
}
