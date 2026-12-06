import { describe, expect, it } from 'vitest'
import { DEFAULT_WEIGHTS, SUGGEST_AT, keepChance, suggestionReason, train } from '../shared/learn/extraKeeps'
import { openDatabase } from '../database/connection'
import { createProject } from '../database/repositories/projects'
import { upsertDiscovered } from '../database/repositories/images'
import { replaceAutoGroups } from '../database/repositories/groups'
import { computeSelection, setOverride } from '../database/repositories/selection'
import { answerSuggestions, examplesFrom, listSuggestions, suggestFrom } from '../database/repositories/suggestions'
import type { DuplicateGroup } from '../shared/types'
import { DEFAULT_SELECTION_PREFERENCES } from '../shared/constants'

describe('extra keeps (pure)', () => {
  it('defaults: a close shot in a small group is likely kept, a far one in a big group is not', () => {
    expect(keepChance(DEFAULT_WEIGHTS, 3, 2)).toBeGreaterThan(SUGGEST_AT)
    expect(keepChance(DEFAULT_WEIGHTS, 30, 8)).toBeLessThan(0.2)
    expect(keepChance(DEFAULT_WEIGHTS, 5, 3)).toBeGreaterThan(keepChance(DEFAULT_WEIGHTS, 5, 9))
    expect(suggestionReason(6, 3, 0.8)).toBe('It is 6 points behind the kept shot in a group of 3. You usually keep shots like this (80% likely).')
  })

  it('learns from answers: many "no" to close shots lower the chance; few answers move it only a little', () => {
    const base = keepChance(DEFAULT_WEIGHTS, 4, 2)
    expect(base).toBeGreaterThan(SUGGEST_AT)
    const few = train(Array.from({ length: 3 }, () => ({ gap: 4, size: 2, kept: false })))
    const many = train(Array.from({ length: 80 }, () => ({ gap: 4, size: 2, kept: false })))
    expect(keepChance(few, 4, 2)).toBeLessThan(base)
    expect(keepChance(few, 4, 2)).toBeGreaterThan(keepChance(many, 4, 2))
    expect(keepChance(many, 4, 2)).toBeLessThan(SUGGEST_AT)
    // And many keeps of close shots in groups of 4 open those up.
    expect(keepChance(DEFAULT_WEIGHTS, 3, 4)).toBeLessThan(SUGGEST_AT)
    expect(keepChance(train(Array.from({ length: 80 }, () => ({ gap: 3, size: 4, kept: true }))), 3, 4)).toBeGreaterThan(SUGGEST_AT)
    expect(train([])).toEqual([...DEFAULT_WEIGHTS])
  })
})

describe('extra keep suggestions', () => {
  type G = DuplicateGroup
  const sel = (decision: 'keep' | 'reject', auto = true) => ({ decision, auto, review: false, reason: '', groupId: 1 })
  const q = (score: number) => ({ score } as G['members'][number]['quality'])
  const group = (id: number, shots: [number, number, 'keep' | 'reject', boolean?][]): G => ({
    id, kind: 'similar', representativeId: shots[0][0], confidence: 0.9, confidenceLabel: 'high', needsReview: false, manual: false, dismissed: false, metrics: {},
    members: shots.map(([imageId, score, d, auto]) => ({ imageId, filename: `IMG_${imageId}.JPG`, relPath: '', sizeBytes: 0, width: null, height: null, captureTime: null, hasThumb: true,
      phashDistance: 0, exactOf: null, faceCount: 2, quality: q(score), selection: sel(d, auto ?? true) }))
  })

  it('suggests close left-out shots only in groups the user has not chosen in', () => {
    const groups = [
      group(1, [[1, 100, 'keep'], [2, 97, 'reject']]), // untouched pair: 2 is close
      group(2, [[4, 100, 'keep'], [5, 98, 'reject', false]]), // the user left 5 out: looked at
      group(3, [[6, 100, 'keep'], ...Array.from({ length: 9 }, (_, k) => [7 + k, 70, 'reject'] as [number, number, 'reject'])]) // far, big
    ]
    const s = suggestFrom(groups, new Map(), DEFAULT_WEIGHTS)
    expect(s.map((x) => x.imageId)).toEqual([2])
    expect(s[0]).toMatchObject({ groupId: 1, gap: 3, size: 2, bestId: 1 })
    // Answered shots are not suggested again; an answer alone does not make the group "looked at".
    expect(suggestFrom(groups, new Map([[7, { answer: 'no' as const, bulk: false }]]), DEFAULT_WEIGHTS).map((x) => x.imageId)).toEqual([2])
    expect(suggestFrom(groups, new Map([[2, { answer: 'keep' as const, bulk: false }]]), DEFAULT_WEIGHTS)).toEqual([])
  })

  it('examples: every other shot of a group the user chose in; only answered shots of a group touched by answers', () => {
    const groups = [
      group(1, [[1, 100, 'keep'], [2, 97, 'keep', false], [3, 60, 'reject']]),
      group(2, [[4, 100, 'keep'], [5, 98, 'keep', false], [6, 90, 'reject']])
    ]
    expect(examplesFrom(groups, new Map())).toEqual([{ gap: 3, size: 3, kept: true }, { gap: 40, size: 3, kept: false }, { gap: 2, size: 3, kept: true }, { gap: 10, size: 3, kept: false }])
    expect(examplesFrom(groups, new Map([[5, { answer: 'keep' as const, bulk: false }]]))).toEqual([{ gap: 3, size: 3, kept: true }, { gap: 40, size: 3, kept: false }, { gap: 2, size: 3, kept: true }])
    // Kept with "Keep all": still kept, but not learned from.
    expect(examplesFrom(groups, new Map([[5, { answer: 'keep' as const, bulk: true }]]))).toEqual([{ gap: 3, size: 3, kept: true }, { gap: 40, size: 3, kept: false }])
  })

  it('answers are stored as the user\'s choices and can be taken back; a direct choice replaces an answer', () => {
    const db = openDatabase(':memory:')
    const p = createProject(db, { name: 'T', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: '/tmp/src', recursive: true }], destinationPath: '/tmp/dst', selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
    upsertDiscovered(db, p.id, 1, [1, 2].map((i) => ({ sourceId: p.sources[0].id, absPath: `/tmp/src/IMG_${i}.JPG`, relPath: `IMG_${i}.JPG`, sizeBytes: 1000 + i, mtimeMs: 0 })))
    const ids = (db.prepare('SELECT id FROM images ORDER BY id').all() as { id: number }[]).map((r) => r.id)
    replaceAutoGroups(db, p.id, [{ kind: 'similar', representativeId: ids[0], members: ids.map((id) => ({ id, phashDistance: 0, exactOf: null })), confidence: 0.9, label: 'high', needsReview: false, metrics: { maxPhashDistance: 0, timeSpanSec: 0, size: 2 } }])
    const answers = () => db.prepare('SELECT image_id id, answer FROM suggestion_answers').all()
    answerSuggestions(db, [{ imageId: ids[1], answer: 'keep' }])
    expect(computeSelection(db, p.id).get(ids[1])).toMatchObject({ decision: 'keep', auto: false })
    expect(answers()).toEqual([{ id: ids[1], answer: 'keep' }])
    answerSuggestions(db, [{ imageId: ids[1], answer: null }])
    expect(computeSelection(db, p.id).get(ids[1])!.auto).toBe(true)
    expect(answers()).toEqual([])
    answerSuggestions(db, [{ imageId: ids[1], answer: 'no' }])
    setOverride(db, ids[1], 'keep') // the user's own choice now
    expect(answers()).toEqual([])
    expect(listSuggestions(db, p.id).examples).toBe(0) // no quality scores in this database: no examples, no crash
  })
})
