import { describe, expect, it } from 'vitest'
import { selectGroup, type SelGroup } from '../apps/desktop/electron/analysis/selection'
import type { QualityScore } from '../shared/types'
import { migrate, openDatabase } from '../database/connection'
import { MIGRATIONS } from '../database/migrations'
import { createProject } from '../database/repositories/projects'
import { upsertDiscovered } from '../database/repositories/images'
import { confirmGroup, getGroup, replaceAutoGroups, dismissGroup } from '../database/repositories/groups'
import { computeSelection, keptFiles, listGroupsToCheck, listReviewPhotos, selectionSummary, setFavourite, setOverride, setOverrides, setProjectMode } from '../database/repositories/selection'
import { DEFAULT_SELECTION_PREFERENCES } from '../shared/constants'

const q = (score: number, reasons: string[] = [], confidence: QualityScore['confidence'] = 'high'): QualityScore =>
  ({ score, rank: 1, profile: 'people', reasons, eyesClosed: 0, mainFaces: 3, eyesRead: 3, confidence,
    terms: { eyes: 0, turned: 0, covered: 0, smiles: 0, worstFace: 0, faceSharp: 0, sharp: 0, highlights: 0, shadows: 0, noise: 0 }, counts: { closed: 0, turned: 0, covered: 0, smiling: 0 } })
const group = (members: [number, number, string, string[]?][], extra: Partial<SelGroup> = {}): SelGroup => ({
  id: 1, kind: 'similar', representativeId: members[0][0], confidenceLabel: 'high', needsReview: false, dismissed: false,
  members: members.map(([imageId, score, phash, reasons]) => ({ imageId, filename: `IMG_${imageId}.JPG`, phash, quality: q(score, reasons) })),
  ...extra
})
const A = '0000000000000000', NEAR = '0000000000000007', FAR = '00000000000fffff', FAR2 = 'fffff00000000000'

describe('selection (Phase 6)', () => {
  it('strict keeps the best shot of a confident group and explains the others', () => {
    const s = selectGroup(group([[1, 80, A, ['1 more person with closed eyes']], [2, 100, NEAR], [3, 92, FAR]]), 'strict')
    expect([...s.values()].some((d) => d.review)).toBe(false)
    expect([...s].filter(([, d]) => d.decision === 'keep').map(([id]) => id)).toEqual([2])
    expect(s.get(1)!.reason).toBe('IMG_2.JPG is better: this shot has 1 more person with closed eyes.')
    expect(s.get(2)!.reason).toBe('Best of 3 similar shots.')
  })

  it('never leaves a photo out when the grouping is uncertain', () => {
    for (const extra of [{ needsReview: true }, { confidenceLabel: 'low' as const }]) {
      const s = selectGroup(group([[1, 40, A], [2, 100, NEAR]], extra), 'strict')
      expect([...s.values()].every((d) => d.decision === 'keep' && d.review)).toBe(true)
    }
    // Conservative also keeps everything in medium-confidence groups; strict does not.
    const medium = group([[1, 40, A], [2, 100, NEAR]], { confidenceLabel: 'medium' })
    expect(selectGroup(medium, 'conservative').get(1)!.decision).toBe('keep')
    expect(selectGroup(medium, 'strict').get(1)!.decision).toBe('reject')
  })

  it('balanced keeps up to two visibly different, close alternatives', () => {
    const g = group([[1, 100, A], [2, 98, NEAR], [3, 95, FAR], [4, 90, FAR2], [5, 70, 'ffffffffffffffff']])
    const s = selectGroup(g, 'balanced')
    expect([1, 2, 3, 4, 5].map((id) => s.get(id)!.decision)).toEqual(['keep', 'reject', 'keep', 'keep', 'reject'])
    expect(s.get(3)!.reason).toMatch(/alternative.*5 point/)
  })

  it('ties go to the representative; close calls are named but not flagged; low-confidence picks are flagged', () => {
    const s = selectGroup(group([[1, 100, A], [2, 100, NEAR]], { representativeId: 2 }), 'strict')
    expect(s.get(2)!.decision).toBe('keep')
    expect(s.get(1)).toMatchObject({ decision: 'reject', review: false })
    expect(s.get(2)!.review).toBe(false)
    const close = selectGroup(group([[1, 100, A], [2, 99, NEAR, ['Eyes more closed']], [3, 97, NEAR]]), 'strict')
    expect(close.get(2)).toMatchObject({ decision: 'reject', review: false })
    expect(close.get(1)!.review).toBe(false)
    expect(close.get(2)!.reason).toMatch(/^Close call \(1 point behind\)/)
    expect(close.get(3)!.review).toBe(false) // 3 points behind is no longer a close call
    expect(close.get(3)!.reason).not.toMatch(/Close call/)
    expect(close.get(1)!.reason).toMatch(/Close call: another shot is within 1 point\./)
    expect(s.get(1)!.reason).toMatch(/Same score as IMG_2/)
    const g = group([[1, 100, A]]); g.members[0].quality = q(100, [], 'low')
    expect(selectGroup({ ...g, members: [...g.members, { imageId: 2, filename: 'b', phash: NEAR, quality: q(90) }] }, 'strict').get(1)!.review).toBe(true)
  })

  it('exact copies keep the representative; manual decides nothing; dismissed groups are unique photos', () => {
    const ex = selectGroup(group([[1, 0, A], [2, 0, A]], { kind: 'exact', representativeId: 2 }), 'strict')
    expect(ex.get(2)!.decision).toBe('keep')
    expect(ex.get(1)!.reason).toBe('Exact copy of IMG_2.JPG, which is kept.')
    expect([...selectGroup(group([[1, 50, A], [2, 100, NEAR]]), 'manual').values()].every((d) => d.decision === 'undecided')).toBe(true)
    expect([...selectGroup(group([[1, 50, A], [2, 100, NEAR]], { dismissed: true }), 'strict').values()].every((d) => d.decision === 'keep')).toBe(true)
  })

  it('the user overrides any decision', () => {
    const s = selectGroup(group([[1, 50, A], [2, 100, NEAR]]), 'strict', new Map([[1, 'keep' as const], [2, 'reject' as const]]))
    expect(s.get(1)).toMatchObject({ decision: 'keep', auto: false })
    expect(s.get(2)).toMatchObject({ decision: 'reject', auto: false })
  })
})

describe('selection repository (migration 009)', () => {
  it('computes decisions for the whole project, keeps overrides, and follows the project mode', () => {
    const db = openDatabase(':memory:')
    const p = createProject(db, { name: 'T', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: '/tmp/src', recursive: true }], destinationPath: '/tmp/dst', selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
    upsertDiscovered(db, p.id, 1, Array.from({ length: 4 }, (_, i) => ({ sourceId: p.sources[0].id, absPath: `/tmp/src/IMG_${i}.JPG`, relPath: `IMG_${i}.JPG`, sizeBytes: 1000 + i, mtimeMs: 0 })))
    const ids = (db.prepare('SELECT id FROM images WHERE project_id = ? ORDER BY id').all(p.id) as { id: number }[]).map((r) => r.id)
    replaceAutoGroups(db, p.id, [{ kind: 'similar', representativeId: ids[0], members: ids.slice(0, 3).map((id) => ({ id, phashDistance: 0, exactOf: null })), confidence: 0.9, label: 'high', needsReview: false, metrics: { maxPhashDistance: 0, timeSpanSec: 0, size: 3 } } as never])
    const first = computeSelection(db, p.id)
    expect(first.get(ids[3])!.reason).toMatch(/Unique/)
    expect([ids[0], ids[1], ids[2]].filter((id) => first.get(id)!.decision === 'keep')).toHaveLength(1)
    expect(selectionSummary(db, p.id)).toMatchObject({ total: 4, keep: 2, reject: 2, overrides: 0, mode: 'strict' })

    const rejected = ids.slice(0, 3).find((id) => first.get(id)!.decision === 'reject')!
    setOverride(db, rejected, 'keep')
    expect(computeSelection(db, p.id).get(rejected)).toMatchObject({ decision: 'keep', auto: false })
    setProjectMode(db, p.id, 'manual')
    expect(selectionSummary(db, p.id)).toMatchObject({ keep: 2, undecided: 2, overrides: 1, mode: 'manual' })
    setOverride(db, rejected, null)
    const g = db.prepare('SELECT id FROM similarity_groups WHERE project_id = ?').get(p.id) as { id: number }
    dismissGroup(db, g.id, true)
    expect(selectionSummary(db, p.id)).toMatchObject({ keep: 4, reject: 0 })

    // Review grid (Phase 7): every photo in capture order, grouped shots marked, favourites stored.
    dismissGroup(db, g.id, false); setProjectMode(db, p.id, 'strict')
    setFavourite(db, ids[3], true)
    const rows = listReviewPhotos(db, p.id)
    expect(rows.map((r) => r.imageId)).toEqual(ids)
    expect(rows.filter((r) => r.groupSize === 3)).toHaveLength(3)
    expect(rows[3]).toMatchObject({ favourite: true, groupId: null, previewable: true, selection: { decision: 'keep' } })
    setFavourite(db, ids[3], false)
    expect(listReviewPhotos(db, p.id)[3].favourite).toBe(false)
  })

  it('"Looks right" keeps what was shown: shots kept in an uncertain group stay kept after it is confirmed', () => {
    const db = openDatabase(':memory:')
    const p = createProject(db, { name: 'T', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: '/tmp/src', recursive: true }], destinationPath: '/tmp/dst', selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
    upsertDiscovered(db, p.id, 1, [1, 2, 3, 4].map((i) => ({ sourceId: p.sources[0].id, absPath: `/tmp/src/IMG_${i}.JPG`, relPath: `IMG_${i}.JPG`, sizeBytes: 1000 + i, mtimeMs: 0 })))
    const ids = (db.prepare('SELECT id FROM images ORDER BY id').all() as { id: number }[]).map((r) => r.id)
    replaceAutoGroups(db, p.id, [{ kind: 'similar', representativeId: ids[0], members: ids.map((id) => ({ id, phashDistance: 0, exactOf: null })), confidence: 0.5, label: 'medium', needsReview: true, metrics: { maxPhashDistance: 0, timeSpanSec: 0, size: 4 } }])
    const gid = (db.prepare('SELECT id FROM similarity_groups').get() as { id: number }).id
    // Uncertain: every shot is kept. The user leaves one out and confirms the rest.
    expect([...computeSelection(db, p.id).values()].every((d) => d.decision === 'keep')).toBe(true)
    setOverride(db, ids[1], 'reject')
    confirmGroup(db, gid)
    const sel = computeSelection(db, p.id)
    expect(ids.map((id) => sel.get(id)!.decision)).toEqual(['keep', 'reject', 'keep', 'keep'])
    expect(getGroup(db, gid)!.members.every((m) => !m.selection!.auto)).toBe(true)
  })

  it('a group leaves "To check" once the user chose for any of its shots; the rest keep the automatic choice', () => {
    const db = openDatabase(':memory:')
    const p = createProject(db, { name: 'T', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: '/tmp/src', recursive: true }], destinationPath: '/tmp/dst', selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
    upsertDiscovered(db, p.id, 1, [1, 2, 3].map((i) => ({ sourceId: p.sources[0].id, absPath: `/tmp/src/IMG_${i}.JPG`, relPath: `IMG_${i}.JPG`, sizeBytes: 1000 + i, mtimeMs: 0 })))
    const ids = (db.prepare('SELECT id FROM images ORDER BY id').all() as { id: number }[]).map((r) => r.id)
    replaceAutoGroups(db, p.id, [{ kind: 'similar', representativeId: ids[0], members: ids.map((id) => ({ id, phashDistance: 0, exactOf: null })), confidence: 0.5, label: 'medium', needsReview: true, metrics: { maxPhashDistance: 0, timeSpanSec: 0, size: 3 } }])
    expect(selectionSummary(db, p.id).groupsToCheck).toBe(1)
    expect(listGroupsToCheck(db, p.id, 0, 10)).toHaveLength(1)
    setOverride(db, ids[2], 'reject')
    expect(selectionSummary(db, p.id)).toMatchObject({ groupsToCheck: 0, review: 0 })
    expect(listGroupsToCheck(db, p.id, 0, 10)).toHaveLength(0)
    const sel = computeSelection(db, p.id)
    expect(ids.map((id) => sel.get(id)!.decision)).toEqual(['keep', 'keep', 'reject'])
    // Manual mode: shots still undecided keep the group in the queue.
    setProjectMode(db, p.id, 'manual')
    expect(selectionSummary(db, p.id).groupsToCheck).toBe(1)
  })

  it('export copies both files of a kept RAW + JPG pair, only the JPG or only the RAW; a lone kept file always', () => {
    const db = openDatabase(':memory:')
    const p = createProject(db, { name: 'T', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: '/tmp/src', recursive: true }], destinationPath: '/tmp/dst', selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
    const files = ['A.JPG', 'A.ARW', 'B.JPG', 'B.ARW', 'C.JPG', 'D.ARW']
    upsertDiscovered(db, p.id, 1, files.map((f, i) => ({ sourceId: p.sources[0].id, absPath: `/tmp/src/${f}`, relPath: f, sizeBytes: 1000 + i, mtimeMs: 0 })))
    const id = (f: string) => (db.prepare('SELECT id FROM images WHERE filename = ?').get(f) as { id: number }).id
    setOverride(db, id('B.JPG'), 'reject') // B.ARW kept by hand below: a lone RAW, its JPG left out
    setOverride(db, id('B.ARW'), 'keep')
    const names = (pairs?: 'both' | 'jpg' | 'raw') => { const r = keptFiles(db, p.id, pairs); return { n: r.pairs, files: r.ids.map((i) => files.find((f) => id(f) === i)).sort() } }
    expect(names()).toEqual({ n: 1, files: ['A.ARW', 'A.JPG', 'B.ARW', 'C.JPG', 'D.ARW'] })
    expect(names('jpg')).toEqual({ n: 1, files: ['A.JPG', 'B.ARW', 'C.JPG', 'D.ARW'] })
    expect(names('raw')).toEqual({ n: 1, files: ['A.ARW', 'B.ARW', 'C.JPG', 'D.ARW'] })
  })

  it('migration 016 restores the shots shown as kept in groups confirmed by the old "Looks right"', () => {
    const db = openDatabase(':memory:', MIGRATIONS.filter((m) => m.version < 16))
    const p = createProject(db, { name: 'T', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: '/tmp/src', recursive: true }], destinationPath: '/tmp/dst', selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
    upsertDiscovered(db, p.id, 1, [1, 2, 3, 4, 5, 6].map((i) => ({ sourceId: p.sources[0].id, absPath: `/tmp/src/IMG_${i}.JPG`, relPath: `IMG_${i}.JPG`, sizeBytes: 1000 + i, mtimeMs: 0 })))
    const ids = (db.prepare('SELECT id FROM images ORDER BY id').all() as { id: number }[]).map((r) => r.id)
    const grp = (members: number[], label: 'medium' | 'high') => ({ kind: 'similar' as const, representativeId: members[0], members: members.map((id) => ({ id, phashDistance: 0, exactOf: null })), confidence: 0.5, label, needsReview: label !== 'high', metrics: { maxPhashDistance: 0, timeSpanSec: 0, size: members.length } })
    replaceAutoGroups(db, p.id, [grp(ids.slice(0, 3), 'medium'), grp(ids.slice(3), 'high')])
    // The old "Looks right": the user left IMG_2 out, then the groups were locked without saving the other shots.
    db.prepare("INSERT INTO selection_overrides (image_id, project_id, decision) VALUES (?, ?, 'reject')").run(ids[1], p.id) // schema before 017
    db.exec('UPDATE similarity_groups SET manual = 1, needs_review = 0')
    expect(ids.map((id) => computeSelection(db, p.id).get(id)!.decision)).toEqual(['keep', 'reject', 'reject', 'keep', 'reject', 'reject'])
    migrate(db)
    // Uncertain group: IMG_1 and IMG_3 kept as shown, IMG_2 left out as chosen. The confident group is unchanged.
    expect(ids.map((id) => computeSelection(db, p.id).get(id)!.decision)).toEqual(['keep', 'reject', 'keep', 'keep', 'reject', 'reject'])
  })

  it('a RAW file follows its JPEG twin, unless the user chose for the RAW', () => {
    const db = openDatabase(':memory:')
    const p = createProject(db, { name: 'T', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: '/tmp/src', recursive: true }], destinationPath: '/tmp/dst', selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
    const files = ['IMG_1.JPG', 'IMG_2.JPG', 'IMG_2.ARW', 'IMG_9.ARW']
    upsertDiscovered(db, p.id, 1, files.map((f, i) => ({ sourceId: p.sources[0].id, absPath: `/tmp/src/${f}`, relPath: f, sizeBytes: 1000 + i, mtimeMs: 0 })))
    const id = (f: string) => (db.prepare('SELECT id FROM images WHERE filename = ?').get(f) as { id: number }).id
    // IMG_1 and IMG_2 are one group with IMG_1 kept: IMG_2 is left out, so its RAW is too. IMG_9.ARW has no twin: unique.
    replaceAutoGroups(db, p.id, [{ kind: 'similar', representativeId: id('IMG_1.JPG'), members: [id('IMG_1.JPG'), id('IMG_2.JPG')].map((i) => ({ id: i, phashDistance: 0, exactOf: null })), confidence: 0.9, label: 'high', needsReview: false, metrics: { maxPhashDistance: 0, timeSpanSec: 0, size: 2 } }])
    const sel = computeSelection(db, p.id)
    expect(sel.get(id('IMG_2.JPG'))!.decision).toBe('reject')
    expect(sel.get(id('IMG_2.ARW'))).toMatchObject({ decision: 'reject', reason: 'RAW file of IMG_2.JPG, which is left out: the two go together.' })
    expect(sel.get(id('IMG_9.ARW'))!.decision).toBe('keep')
    setOverride(db, id('IMG_2.JPG'), 'keep')
    expect(computeSelection(db, p.id).get(id('IMG_2.ARW'))!.decision).toBe('keep')
    setOverride(db, id('IMG_2.ARW'), 'reject') // the user's choice for the RAW wins
    expect(listReviewPhotos(db, p.id).find((r) => r.filename === 'IMG_2.ARW')!.selection).toMatchObject({ decision: 'reject', auto: false })
  })

  it('a RAW + JPEG pair counts once as worth a check', () => {
    const db = openDatabase(':memory:')
    const p = createProject(db, { name: 'T', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: '/tmp/src', recursive: true }], destinationPath: '/tmp/dst', selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
    const files = ['IMG_1.JPG', 'IMG_2.JPG', 'IMG_2.ARW']
    upsertDiscovered(db, p.id, 1, files.map((f, i) => ({ sourceId: p.sources[0].id, absPath: `/tmp/src/${f}`, relPath: f, sizeBytes: 1000 + i, mtimeMs: 0 })))
    const id = (f: string) => (db.prepare('SELECT id FROM images WHERE filename = ?').get(f) as { id: number }).id
    // Uncertain grouping: every shot is kept and flagged; the RAW twin carries the same flag.
    replaceAutoGroups(db, p.id, [{ kind: 'similar', representativeId: id('IMG_1.JPG'), members: [id('IMG_1.JPG'), id('IMG_2.JPG')].map((i) => ({ id: i, phashDistance: 0, exactOf: null })), confidence: 0.55, label: 'medium', needsReview: true, metrics: { maxPhashDistance: 0, timeSpanSec: 0, size: 2 } }])
    expect(computeSelection(db, p.id).get(id('IMG_2.ARW'))!.review).toBe(true)
    expect(selectionSummary(db, p.id).review).toBe(2)
  })

  it('To check queue: uncertain groups and flagged shots; a group leaves it once every shot is chosen', () => {
    const db = openDatabase(':memory:')
    const p = createProject(db, { name: 'T', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: '/tmp/src', recursive: true }], destinationPath: '/tmp/dst', selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
    const files = ['A1.JPG', 'A2.JPG', 'A3.JPG', 'B1.JPG', 'B2.JPG']
    upsertDiscovered(db, p.id, 1, files.map((f, i) => ({ sourceId: p.sources[0].id, absPath: `/tmp/src/${f}`, relPath: f, sizeBytes: 1000 + i, mtimeMs: 0 })))
    const id = (f: string) => (db.prepare('SELECT id FROM images WHERE filename = ?').get(f) as { id: number }).id
    const grp = (fs: string[], label: 'high' | 'medium') => ({ kind: 'similar' as const, representativeId: id(fs[0]), members: fs.map((f) => ({ id: id(f), phashDistance: 0, exactOf: null })),
      confidence: label === 'high' ? 0.9 : 0.55, label, needsReview: label !== 'high', metrics: { maxPhashDistance: 0, timeSpanSec: 0, size: fs.length } })
    replaceAutoGroups(db, p.id, [grp(['A1.JPG', 'A2.JPG', 'A3.JPG'], 'medium'), grp(['B1.JPG', 'B2.JPG'], 'high')])
    const queue = () => listGroupsToCheck(db, p.id, 0, 100).map((g) => g.members.length)
    const before = queue()
    expect(before).toContain(3) // the uncertain group
    expect(selectionSummary(db, p.id).groupsToCheck).toBe(before.length)
    // Enter in the viewer: keep A2, leave out the rest, in one step.
    setOverrides(db, [{ imageId: id('A1.JPG'), decision: 'reject' }, { imageId: id('A2.JPG'), decision: 'keep' }, { imageId: id('A3.JPG'), decision: 'reject' }])
    expect(queue()).not.toContain(3)
    expect(selectionSummary(db, p.id).groupsToCheck).toBe(before.length - 1)
    expect(computeSelection(db, p.id).get(id('A2.JPG'))).toMatchObject({ decision: 'keep', auto: false, review: false })
    // Undo restores the automatic choices: back in the queue.
    setOverrides(db, ['A1.JPG', 'A2.JPG', 'A3.JPG'].map((f) => ({ imageId: id(f), decision: null })))
    expect(queue()).toEqual(before)
  })
})
