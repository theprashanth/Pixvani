/** Worker thread for CPU-heavy, pure grouping work, so the Electron main thread (and the UI) stays responsive. */
import { parentPort } from 'node:worker_threads'
import { runTask, type WorkerTask } from './runner'

parentPort?.on('message', (task: WorkerTask & { seq: number }) => {
  try {
    const result = runTask(task)
    parentPort!.postMessage({ seq: task.seq, ok: true, result })
  } catch (e) {
    parentPort!.postMessage({ seq: task.seq, ok: false, error: (e as Error).message })
  }
})
