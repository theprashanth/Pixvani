/** Worker thread for CPU-heavy, pure grouping work, so the Electron main thread (and the UI) stays responsive. */
import { parentPort } from 'node:worker_threads'
import { findDuplicateGroups } from './duplicates'
import { clusterPeople } from './faces'
import type { WorkerTask } from './runner'

parentPort?.on('message', (task: WorkerTask & { seq: number }) => {
  try {
    const result = task.kind === 'group' ? findDuplicateGroups(task.items, task.sensitivity) : clusterPeople(task.faces)
    parentPort!.postMessage({ seq: task.seq, ok: true, result })
  } catch (e) {
    parentPort!.postMessage({ seq: task.seq, ok: false, error: (e as Error).message })
  }
})
