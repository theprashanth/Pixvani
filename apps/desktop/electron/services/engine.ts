import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { EngineStatus } from '@shared/types'

interface Pending { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }

interface HealthData {
  python: string
  engine_version: string
  capabilities: Record<string, boolean>
  required_models: { id: string; installed: boolean }[]
}

/** The user's own Python settings must not change which code the engine loads. */
function cleanEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  for (const k of ['PYTHONPATH', 'PYTHONHOME', 'PYTHONSTARTUP', 'PYTHONUSERBASE', 'PYTHONINSPECT']) delete env[k]
  return env
}

export function resolvePython(appRoot: string): string | null {
  const candidates = [
    process.env.PIXVANI_PYTHON,
    path.join(appRoot, 'engine', 'python', 'bin', 'python3'), // packaged app: bundled runtime (scripts/build-engine-runtime.sh)
    path.join(appRoot, 'engine', '.venv', 'bin', 'python'),
    path.join(appRoot, 'engine', '.venv', 'Scripts', 'python.exe')
  ].filter(Boolean) as string[]
  return candidates.find((c) => existsSync(c)) ?? null
}

/**
 * Supervises the local Python engine worker. Status is derived solely from real health responses:
 * "ready" requires a live worker, core imaging libraries, and every model the current pipeline needs.
 */
export class EngineManager extends EventEmitter {
  private proc: ChildProcessWithoutNullStreams | null = null
  private pending = new Map<string, Pending>()
  private restarts = 0
  private stopping = false
  private status: EngineStatus = this.make('initializing', 'Starting local AI engine…')

  constructor(private appRoot: string, private modelsDir?: string) { super() }

  getStatus(): EngineStatus { return this.status }

  private make(state: EngineStatus['state'], message: string, extra: Partial<EngineStatus> = {}): EngineStatus {
    return { state, message, engineVersion: null, pythonVersion: null, capabilities: {}, requiredModels: [], lastCheckedAt: new Date().toISOString(), ...extra }
  }

  private setStatus(s: EngineStatus) { this.status = s; this.emit('status', s) }

  async start(): Promise<EngineStatus> {
    this.stopping = false
    this.setStatus(this.make('initializing', 'Starting local AI engine…'))
    const python = resolvePython(this.appRoot)
    const worker = path.join(this.appRoot, 'engine', 'workers', 'main.py')
    if (!python) {
      this.setStatus(this.make('offline', 'Engine environment not installed. Run "npm run engine:setup".'))
      return this.status
    }
    if (!existsSync(worker)) {
      this.setStatus(this.make('error', 'Engine worker files are missing from this installation.'))
      return this.status
    }
    const proc = spawn(python, ['-u', worker], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...cleanEnv(), PYTHONDONTWRITEBYTECODE: '1', PYTHONNOUSERSITE: '1', ...(this.modelsDir ? { PIXVANI_MODELS_DIR: this.modelsDir } : {}) } })
    this.proc = proc
    createInterface({ input: proc.stdout }).on('line', (line) => this.onLine(line))
    let stderrTail = ''
    proc.stderr.on('data', (d: Buffer) => { stderrTail = (stderrTail + d.toString()).slice(-2000) })
    proc.on('error', (e) => this.setStatus(this.make('error', `Engine failed to start: ${e.message}`)))
    proc.on('exit', (code) => {
      this.proc = null
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('Engine exited')) }
      this.pending.clear()
      if (this.stopping) { this.setStatus(this.make('offline', 'Engine stopped.')); return }
      const detail = stderrTail.trim().split('\n').pop() ?? ''
      if (this.restarts < 3) {
        this.restarts++
        this.setStatus(this.make('initializing', `Engine exited (code ${code}). Restarting (attempt ${this.restarts}/3)…`))
        setTimeout(() => void this.start(), 1000 * this.restarts)
      } else {
        this.setStatus(this.make('error', `Engine stopped unexpectedly (code ${code}). ${detail}`.trim()))
      }
    })
    return this.checkHealth()
  }

  async checkHealth(): Promise<EngineStatus> {
    try {
      const h = (await this.request('health', {}, 30000)) as HealthData
      this.restarts = 0
      const missingModels = h.required_models.filter((m) => !m.installed)
      const extra = { engineVersion: h.engine_version, pythonVersion: h.python, capabilities: h.capabilities, requiredModels: h.required_models }
      if (!h.capabilities.core_imaging) {
        this.setStatus(this.make('error', 'Core imaging libraries (NumPy, OpenCV, Pillow) are missing. Run "npm run engine:setup".', extra))
      } else if (missingModels.length > 0) {
        this.setStatus(this.make('error', `AI models not installed (${missingModels.map((m) => m.id).join(', ')}). Install them in Settings → AI Engine.`, extra))
      } else {
        this.setStatus(this.make('ready', 'Local engine ready', extra))
      }
    } catch (e) {
      if (this.status.state === 'initializing' && !this.proc) return this.status
      this.setStatus(this.make('error', `Engine did not respond: ${(e as Error).message}`))
    }
    return this.status
  }

  request(type: string, payload: Record<string, unknown>, timeoutMs = 60000): Promise<unknown> {
    const proc = this.proc
    if (!proc) return Promise.reject(new Error('Engine is not running'))
    const id = randomUUID()
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`timed out after ${timeoutMs} ms`)) }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      proc.stdin.write(JSON.stringify({ id, type, payload }) + '\n')
    })
  }

  private onLine(line: string) {
    let msg: { id?: string | null; ok?: boolean; data?: unknown; error?: string; event?: string }
    try { msg = JSON.parse(line) } catch { return }
    if (msg.event) { this.emit('event', msg); return }
    if (!msg.id) return
    const p = this.pending.get(msg.id)
    if (!p) return
    clearTimeout(p.timer)
    this.pending.delete(msg.id)
    if (msg.ok) p.resolve(msg.data)
    else p.reject(new Error(msg.error ?? 'Engine error'))
  }

  async stop(): Promise<void> {
    this.stopping = true
    const proc = this.proc
    if (!proc) return
    try { await this.request('shutdown', {}, 3000) } catch { /* fall through to kill */ }
    if (this.proc) this.proc.kill()
  }

  async restart(): Promise<EngineStatus> {
    await this.stop()
    this.restarts = 0
    return this.start()
  }
}
