import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { scanFolder } from '../apps/desktop/electron/services/folderScan'
import { validateDestination } from '../apps/desktop/electron/services/destination'
import { AuthorizedRoots, isWithin } from '../apps/desktop/electron/services/paths'

const tmp = mkdtempSync(path.join(os.tmpdir(), 'pixvani-test-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

const src = path.join(tmp, 'Wedding')
mkdirSync(path.join(src, 'Reception'), { recursive: true })
writeFileSync(path.join(src, 'DSC_0001.JPG'), Buffer.alloc(10))
writeFileSync(path.join(src, 'DSC_0002.jpeg'), Buffer.alloc(20))
writeFileSync(path.join(src, 'IMG_1.CR3'), Buffer.alloc(30))
writeFileSync(path.join(src, '._DSC_0001.JPG'), Buffer.alloc(4)) // AppleDouble junk
writeFileSync(path.join(src, 'notes.pdf'), 'x')
writeFileSync(path.join(src, 'DSC_0001.xmp'), 'x')
writeFileSync(path.join(src, 'Reception', 'R1.png'), Buffer.alloc(40))
symlinkSync(src, path.join(src, 'Reception', 'loop')) // recursive symlink loop

describe('folder scan', () => {
  it('counts supported photos recursively, skipping junk, sidecars and symlink loops', async () => {
    const s = await scanFolder(src, { recursive: true })
    expect(s.photoCount).toBe(4)
    expect(s.totalBytes).toBe(100)
    expect(s.formats).toEqual({ jpg: 1, jpeg: 1, cr3: 1, png: 1 })
    expect(s.unsupportedCount).toBe(1)
  })
  it('respects the non-recursive option', async () => {
    expect((await scanFolder(src, { recursive: false })).photoCount).toBe(3)
  })
  it('excludes the destination folder when nested in a source', async () => {
    const dest = path.join(src, 'Pixvani_Selected')
    mkdirSync(dest)
    writeFileSync(path.join(dest, 'copy.jpg'), Buffer.alloc(5))
    expect((await scanFolder(src, { recursive: true, exclude: [dest] })).photoCount).toBe(4)
    rmSync(dest, { recursive: true })
  })
})

describe('destination validation', () => {
  it('rejects a destination inside the source', async () => {
    const dest = path.join(src, 'Reception')
    const v = await validateDestination(dest, [src])
    expect(v.insideSource).toBe(true)
    expect(v.problems.length).toBeGreaterThan(0)
  })
  it('accepts a separate writable folder', async () => {
    const dest = path.join(tmp, 'Pixvani_Selected')
    mkdirSync(dest)
    const v = await validateDestination(dest, [src])
    expect(v.problems).toEqual([])
    expect(v.writable).toBe(true)
    expect(v.freeBytes).toBeGreaterThan(0)
  })
  it('reports a missing folder', async () => {
    expect((await validateDestination(path.join(tmp, 'missing'), [src])).problems[0]).toMatch(/does not exist/)
  })
})

describe('path guard', () => {
  it('isWithin handles prefixes safely', () => {
    expect(isWithin('/a/b/c', '/a/b')).toBe(true)
    expect(isWithin('/a/bc', '/a/b')).toBe(false)
    expect(isWithin('/a/b/../c', '/a/b')).toBe(false)
  })
  it('refuses paths outside authorised roots, including via symlinks', async () => {
    const roots = new AuthorizedRoots()
    await roots.add(src)
    await expect(roots.assert(path.join(src, 'Reception'))).resolves.toBeTruthy()
    await expect(roots.assert(tmp)).rejects.toThrow()
    await expect(roots.assert('relative/path')).rejects.toThrow()
    const outside = path.join(tmp, 'outside')
    mkdirSync(outside)
    symlinkSync(outside, path.join(src, 'escape'))
    await expect(roots.assert(path.join(src, 'escape'))).rejects.toThrow()
  })
})
