import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { findDuplicateGroups, type DupGroup, type DupItem, type Sensitivity } from './duplicates'
import { clusterPeople } from './faces'
import { findMoments, type MomentItem } from './moments'

export type WorkerTask =
  | { kind: 'group'; items: DupItem[]; sensitivity: Sensitivity }
  | { kind: 'cluster'; faces: Parameters<typeof clusterPeople>[0] }
  | { kind: 'moments'; items: MomentItem[] }

/**
 * Runs grouping/clustering in a worker thread when the built worker exists (the packaged/built app),
 * and in-process otherwise (unit tests run the TypeScript sources directly). Same code, same results.
 */
export class AnalysisRunner {
  private worker: Worker | null = null
  private seq = 0
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()

  constructor(private workerPath: string | null = AnalysisRunner.defaultPath()) {}

  static defaultPath(): string | null {
    try {
      const p = fileURLToPath(new URL('./groupingWorker.js', import.meta.url))
      return existsSync(p) ? p : null
    } catch { return null }
  }

  get usesWorker(): boolean { return this.workerPath != null }

  private ensure(): Worker {
    if (this.worker) return this.worker
    const w = new Worker(this.workerPath!)
    w.on('message', (m: { seq: number; ok: boolean; result?: unknown; error?: string }) => {
      const p = this.pending.get(m.seq)
      if (!p) return
      this.pending.delete(m.seq)
      if (m.ok) p.resolve(m.result)
      else p.reject(new Error(m.error))
    })
    const fail = (e: Error) => { for (const p of this.pending.values()) p.reject(e); this.pending.clear(); this.worker = null }
    w.on('error', fail)
    w.on('exit', (code) => { if (code !== 0) fail(new Error(`grouping worker exited (${code})`)); this.worker = null })
    w.unref()
    this.worker = w
    return w
  }

  private run<T>(task: WorkerTask): Promise<T> {
    if (!this.workerPath) {
      return Promise.resolve(runTask(task) as T)
    }
    const seq = ++this.seq
    return new Promise<T>((resolve, reject) => {
      this.pending.set(seq, { resolve: resolve as (v: unknown) => void, reject })
      this.ensure().postMessage({ ...task, seq })
    })
  }

  group(items: DupItem[], sensitivity: Sensitivity): Promise<DupGroup[]> { return this.run({ kind: 'group', items, sensitivity }) }
  cluster(faces: Parameters<typeof clusterPeople>[0]): Promise<number[]> { return this.run({ kind: 'cluster', faces }) }
  moments(items: MomentItem[]): Promise<number[][]> { return this.run({ kind: 'moments', items }) }

  async close(): Promise<void> { await this.worker?.terminate(); this.worker = null }
}

/** Executes one task (shared by the worker thread and the in-process fallback). */
export function runTask(task: WorkerTask): unknown {
  if (task.kind === 'group') return findDuplicateGroups(task.items, task.sensitivity)
  if (task.kind === 'cluster') return clusterPeople(task.faces)
  return findMoments(task.items)
}
