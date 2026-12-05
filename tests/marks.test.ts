import { describe, expect, it } from 'vitest'
import { markForKey } from '../shared/marks'
import { openDatabase } from '../database/connection'
import { createProject } from '../database/repositories/projects'
import { upsertDiscovered } from '../database/repositories/images'
import { listReviewPhotos, setMark } from '../database/repositories/selection'
import { DEFAULT_SELECTION_PREFERENCES } from '../shared/constants'

describe('marking keys', () => {
  it('1–5 stars, 0 none, 6–9 colour toggles, other keys nothing', () => {
    const none = { rating: 0, color: null }
    expect(markForKey('4', none)).toEqual({ rating: 4 })
    expect(markForKey('0', { rating: 3, color: null })).toEqual({ rating: 0 })
    expect(markForKey('6', none)).toEqual({ color: 'red' })
    expect(markForKey('6', { rating: 0, color: 'red' })).toEqual({ color: null })
    expect(markForKey('9', { rating: 0, color: 'red' })).toEqual({ color: 'blue' })
    expect(markForKey('p', none)).toBeNull()
  })
})

describe('marks storage', () => {
  it('keeps the other field, lists marks with the photos, and drops the row when both are cleared', () => {
    const db = openDatabase(':memory:')
    const p = createProject(db, { name: 'T', eventType: 'Marriage', eventDate: null, notes: null, sources: [{ path: '/tmp/src', recursive: true }], destinationPath: '/tmp/dst', selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES } })
    upsertDiscovered(db, p.id, 1, [{ sourceId: p.sources[0].id, absPath: '/tmp/src/A.JPG', relPath: 'A.JPG', sizeBytes: 1, mtimeMs: 0 }])
    const id = (db.prepare('SELECT id FROM images').get() as { id: number }).id
    expect(setMark(db, id, { rating: 4 })).toEqual({ rating: 4, color: null })
    expect(setMark(db, id, { color: 'green' })).toEqual({ rating: 4, color: 'green' })
    expect(listReviewPhotos(db, p.id)[0]).toMatchObject({ rating: 4, color: 'green' })
    setMark(db, id, { rating: 0, color: null })
    expect((db.prepare('SELECT COUNT(*) n FROM photo_marks').get() as { n: number }).n).toBe(0)
    expect(listReviewPhotos(db, p.id)[0]).toMatchObject({ rating: 0, color: null })
    expect(() => setMark(db, 999, { rating: 1 })).toThrow(/not found/)
  })
})
