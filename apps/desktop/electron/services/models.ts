import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, copyFile } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ModelInfo, ModelInstallProgress } from '@shared/types'
import type { Db } from '../../../../database/connection'

export interface ModelEntry { id: string; name: string; file: string; version: string; license: string; url: string; sha256: string; size: number }

export async function loadRegistry(appRoot: string): Promise<ModelEntry[]> {
  return (JSON.parse(await readFile(path.join(appRoot, 'engine', 'models.json'), 'utf8')) as { models: ModelEntry[] }).models
}

async function sha256(file: string): Promise<string> {
  const h = createHash('sha256')
  await pipeline(createReadStream(file), h)
  return h.digest('hex')
}

/**
 * Installs the pipeline's models into userData/models. Each file is downloaded once (or copied from
 * PIXVANI_MODEL_SOURCE, a local folder, for offline installs), verified against its pinned SHA-256
 * and recorded in model_versions. A file that fails verification is deleted, never used.
 */
export class ModelManager {
  private verified = new Map<string, string>() // path → "size:mtime" that passed verification
  private installing: Promise<ModelInfo[]> | null = null

  constructor(private appRoot: string, readonly dir: string, private db: Db) {}

  private async isInstalled(m: ModelEntry): Promise<boolean> {
    const p = path.join(this.dir, m.file)
    try {
      const st = await stat(p)
      if (st.size !== m.size) return false
      const key = `${st.size}:${st.mtimeMs}`
      if (this.verified.get(p) === key) return true
      if ((await sha256(p)) !== m.sha256) return false
      this.verified.set(p, key)
      return true
    } catch { return false }
  }

  async list(): Promise<ModelInfo[]> {
    const reg = await loadRegistry(this.appRoot)
    return Promise.all(reg.map(async (m) => ({ id: m.id, name: m.name, version: m.version, license: m.license, size: m.size, installed: await this.isInstalled(m) })))
  }

  install(onProgress: (p: ModelInstallProgress) => void): Promise<ModelInfo[]> {
    this.installing ??= this.doInstall(onProgress).finally(() => { this.installing = null })
    return this.installing
  }

  private async doInstall(onProgress: (p: ModelInstallProgress) => void): Promise<ModelInfo[]> {
    await mkdir(this.dir, { recursive: true })
    const source = process.env.PIXVANI_MODEL_SOURCE
    for (const m of await loadRegistry(this.appRoot)) {
      if (await this.isInstalled(m)) { onProgress({ modelId: m.id, received: m.size, total: m.size, done: true, error: null }); continue }
      const dest = path.join(this.dir, m.file)
      const part = dest + '.part'
      try {
        if (source) {
          await copyFile(path.join(source, m.file), part)
        } else {
          const res = await fetch(m.url, { redirect: 'follow' })
          if (!res.ok || !res.body) throw new Error(`download failed (HTTP ${res.status})`)
          let received = 0
          let last = 0
          const counter = new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, ctl) {
              received += chunk.byteLength
              if (Date.now() - last > 200) { last = Date.now(); onProgress({ modelId: m.id, received, total: m.size, done: false, error: null }) }
              ctl.enqueue(chunk)
            }
          })
          await pipeline(Readable.fromWeb(res.body.pipeThrough(counter) as never), createWriteStream(part))
        }
        const got = await sha256(part)
        if (got !== m.sha256) throw new Error('downloaded file failed SHA-256 verification')
        await rename(part, dest)
        this.db.prepare(`INSERT INTO model_versions (model_id, version, license, sha256) VALUES (?, ?, ?, ?)
          ON CONFLICT(model_id, version) DO UPDATE SET sha256 = excluded.sha256, installed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`).run(m.id, m.version, m.license, m.sha256)
        onProgress({ modelId: m.id, received: m.size, total: m.size, done: true, error: null })
      } catch (e) {
        await rm(part, { force: true })
        const msg = (e as Error).message
        onProgress({ modelId: m.id, received: 0, total: m.size, done: true, error: msg })
        throw new Error(`Could not install ${m.name}: ${msg}`)
      }
    }
    return this.list()
  }
}
