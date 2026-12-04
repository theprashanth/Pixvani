import { realpath } from 'node:fs/promises'
import path from 'node:path'

/** True when `child` is `parent` or lives inside it (pure string check on normalised absolute paths). */
export function isWithin(child: string, parent: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(child))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** Resolves symlinks so containment checks cannot be escaped through links. Falls back to path.resolve for missing paths. */
export async function canonical(p: string): Promise<string> {
  if (typeof p !== 'string' || p.length === 0 || p.includes('\0')) throw new Error('Invalid path')
  if (!path.isAbsolute(p)) throw new Error('Path must be absolute')
  try {
    return await realpath(p)
  } catch {
    return path.resolve(p)
  }
}

/**
 * Tracks filesystem locations the user explicitly authorised (via the native folder picker,
 * or stored in an existing project). Renderer-supplied paths outside these roots are refused.
 */
export class AuthorizedRoots {
  private roots = new Set<string>()

  async add(p: string): Promise<string> {
    const c = await canonical(p)
    this.roots.add(c)
    return c
  }

  async assert(p: string): Promise<string> {
    const c = await canonical(p)
    for (const r of this.roots) if (isWithin(c, r)) return c
    throw new Error('This location has not been selected through Pixvani. Please choose it with the folder picker.')
  }

  list(): string[] {
    return [...this.roots]
  }
}
