import { describe, expect, it } from 'vitest'
import { migrate, openDatabase } from '../database/connection'
import { MIGRATIONS } from '../database/migrations'
import { createProject, getProject, listProjects, removeProject, renameProject, setProjectArchived } from '../database/repositories/projects'
import { getDashboardStats } from '../database/repositories/stats'
import { setOverride } from '../database/repositories/selection'
import { getPreferences, setPreferences, DEFAULT_PREFERENCES } from '../database/repositories/preferences'
import { DEFAULT_SELECTION_PREFERENCES } from '../shared/constants'
import type { CreateProjectInput } from '../shared/types'

const input = (over: Partial<CreateProjectInput> = {}): CreateProjectInput => ({
  name: 'Rahul & Priya', eventType: 'Marriage', eventDate: '2025-01-24', notes: null,
  sources: [{ path: '/Volumes/SSD/Wedding', recursive: true }], destinationPath: '/Volumes/SSD/Pixvani_Selected',
  selectionMode: 'strict', preferences: { ...DEFAULT_SELECTION_PREFERENCES }, ...over
})

describe('database', () => {
  it('applies migrations once and is idempotent', () => {
    const db = openDatabase(':memory:')
    expect(migrate(db, MIGRATIONS)).toEqual([])
    const v = db.prepare('SELECT version FROM schema_migrations').all()
    expect(v).toHaveLength(MIGRATIONS.length)
  })

  it('returns real zero stats on a fresh install', () => {
    const db = openDatabase(':memory:')
    expect(getDashboardStats(db)).toEqual({ totalProjects: 0, photosAnalyzed: 0, photosSelected: 0, photosFilteredPct: null, exportSpaceSavedBytes: 0, incompleteProjects: 0 })
  })

  it('creates, renames, archives and removes projects', () => {
    const db = openDatabase(':memory:')
    const p = createProject(db, input(), { '/Volumes/SSD/Wedding': { volumePath: '/Volumes/SSD', photoCount: 120, totalBytes: 999 } })
    expect(p.status).toBe('not_started')
    expect(p.totalPhotos).toBe(120)
    expect(p.sources[0]).toMatchObject({ path: '/Volumes/SSD/Wedding', recursive: true, photoCount: 120 })
    expect(renameProject(db, p.id, '  New name ').name).toBe('New name')
    setProjectArchived(db, p.id, true)
    expect(listProjects(db)).toHaveLength(0)
    expect(listProjects(db, { includeArchived: true })).toHaveLength(1)
    removeProject(db, p.id)
    expect(getProject(db, p.id)).toBeNull()
    expect(db.prepare('SELECT COUNT(*) n FROM project_sources').get()).toEqual({ n: 0 })
  })

  it('dashboard counts come from fingerprints and the live selection of reviewable projects', () => {
    const db = openDatabase(':memory:')
    const a = createProject(db, input())
    const b = createProject(db, input({ name: 'In progress' }))
    const src = (pid: number) => (db.prepare('SELECT id FROM project_sources WHERE project_id = ?').get(pid) as { id: number }).id
    const addImg = (pid: number, n: number, size: number) => Number(db.prepare(
      `INSERT INTO images (project_id, source_id, abs_path, rel_path, filename, ext, size_bytes, mtime_ms, phash) VALUES (?, ?, ?, ?, ?, 'jpg', ?, 0, ?)`
    ).run(pid, src(pid), `/x/${pid}/${n}.jpg`, `${n}.jpg`, `${n}.jpg`, size, `000000000000000${n}`).lastInsertRowid)
    const ids = [1, 2, 3, 4].map((n) => addImg(a.id, n, 100))
    addImg(b.id, 1, 100)
    // Unique photos are kept; three are left out by the user.
    for (const id of ids.slice(1)) setOverride(db, id, 'reject')
    db.prepare("UPDATE projects SET status = 'in_review' WHERE id = ?").run(a.id)
    const s = getDashboardStats(db)
    expect(s.totalProjects).toBe(2)
    expect(s.photosAnalyzed).toBe(5)
    expect(s.photosSelected).toBe(1)
    expect(s.photosFilteredPct).toBe(75)
    expect(s.exportSpaceSavedBytes).toBe(300)
    expect(s.incompleteProjects).toBe(2)
  })

  it('persists preferences and ignores unknown keys', () => {
    const db = openDatabase(':memory:')
    expect(getPreferences(db)).toEqual(DEFAULT_PREFERENCES)
    setPreferences(db, { theme: 'dark', showHero: false, ...({ evil: 1 } as object) })
    expect(getPreferences(db)).toMatchObject({ theme: 'dark', showHero: false })
    expect(db.prepare("SELECT COUNT(*) n FROM preferences WHERE key = 'evil'").get()).toEqual({ n: 0 })
  })

  it('quality weights saved before an aspect existed get its default', () => {
    const db = openDatabase(':memory:')
    db.prepare("INSERT INTO preferences (key, value) VALUES ('qualityWeights', ?)").run(JSON.stringify({ eyes: 2, faceSharpness: 1, sharpness: 1, exposure: 1, noise: 0.5 }))
    expect(getPreferences(db).qualityWeights).toEqual({ ...DEFAULT_PREFERENCES.qualityWeights, eyes: 2 })
  })

  it('rolls back a failing migration', () => {
    const db = openDatabase(':memory:')
    expect(() => migrate(db, [...MIGRATIONS, { version: 99, name: 'bad', sql: 'CREATE TABLE t (a); SELECT nope FROM missing;' }])).toThrow()
    expect(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE name = 't'").get()).toEqual({ n: 0 })
  })
})
