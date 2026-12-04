import { create } from 'zustand'
import type { AppNotification, AppPreferences, DashboardStats, EngineStatus, ProcessingProgress, Project, StorageVolume } from '@shared/types'
import { api, call } from '../services/api'

export type Page = 'dashboard' | 'new-project' | 'projects' | 'processing' | 'selections' | 'galleries' | 'reports' | 'settings' | 'help'

export interface Toast { id: number; level: 'info' | 'success' | 'warning' | 'error'; message: string }

interface AppState {
  page: Page
  pageParams: { projectId?: number; sourcePath?: string }
  prefs: AppPreferences | null
  engine: EngineStatus | null
  volumes: StorageVolume[]
  projects: Project[]
  stats: DashboardStats | null
  notifications: AppNotification[]
  toasts: Toast[]
  progress: ProcessingProgress | null
  runAction: (fn: () => Promise<unknown>, ok?: string) => Promise<boolean>
  loaded: boolean
  loadError: string | null
  navigate: (page: Page, params?: AppState['pageParams']) => void
  init: () => Promise<void>
  /** stats: also recompute the Dashboard figures (uses the full selection of every analysed project, ~0.2 s each). */
  refreshProjects: (opts?: { stats?: boolean }) => Promise<void>
  refreshVolumes: () => Promise<void>
  updatePrefs: (patch: Partial<AppPreferences>) => Promise<void>
  setPrefs: (p: AppPreferences) => void
  toast: (level: Toast['level'], message: string) => void
  dismissToast: (id: number) => void
  markNotificationsRead: () => Promise<void>
}

let toastSeq = 1
let initialized = false

export const useApp = create<AppState>((set, get) => ({
  page: 'dashboard',
  pageParams: {},
  prefs: null,
  engine: null,
  volumes: [],
  projects: [],
  stats: null,
  notifications: [],
  toasts: [],
  progress: null,
  loaded: false,
  loadError: null,

  navigate: (page, params = {}) => set({ page, pageParams: params }),

  init: async () => {
    if (initialized) return
    initialized = true
    const px = api()
    px.engine.onStatus((engine) => set({ engine }))
    px.storage.onChanged((volumes) => set({ volumes }))
    let lastRefresh = 0
    let lastState = ''
    px.processing.onProgress((progress) => {
      set({ progress })
      // Refresh project rows/stats at most every 2 s, and immediately when the job state changes.
      const now = Date.now()
      if (progress.state !== lastState || now - lastRefresh > 2000) {
        // Dashboard figures only when the job state changes: recomputing them on every tick blocked the main process.
        const changed = progress.state !== lastState
        lastState = progress.state
        lastRefresh = now
        void get().refreshProjects({ stats: changed })
      }
    })
    px.notifications.onNew((n) => set((s) => ({ notifications: [n, ...s.notifications].slice(0, 50) })))
    try {
      const [prefs, engine, notifications, progress] = await Promise.all([call(px.preferences.get()), call(px.engine.status()), call(px.notifications.list()), call(px.processing.active())])
      set({ prefs, engine, notifications, progress })
      await Promise.all([get().refreshProjects(), get().refreshVolumes()])
      set({ loaded: true })
    } catch (e) {
      set({ loadError: (e as Error).message, loaded: true })
    }
  },

  refreshProjects: async (opts = { stats: true }) => {
    const px = api()
    if (!opts.stats) { set({ projects: await call(px.projects.list()) }); return }
    const [projects, stats] = await Promise.all([call(px.projects.list()), call(px.dashboard.stats())])
    set({ projects, stats })
  },

  refreshVolumes: async () => set({ volumes: await call(api().storage.volumes()) }),

  updatePrefs: async (patch) => {
    const prev = get().prefs
    if (prev) set({ prefs: { ...prev, ...patch } })
    try {
      set({ prefs: await call(api().preferences.set(patch)) })
    } catch (e) {
      set({ prefs: prev })
      get().toast('error', (e as Error).message)
    }
  },
  setPrefs: (prefs) => set({ prefs }),

  toast: (level, message) => {
    const id = toastSeq++
    set((s) => ({ toasts: [...s.toasts, { id, level, message }] }))
    setTimeout(() => get().dismissToast(id), level === 'error' ? 7000 : 4000)
  },
  runAction: async (fn, ok) => {
    try { await fn(); if (ok) get().toast('success', ok); await get().refreshProjects(); return true } catch (e) { get().toast('error', (e as Error).message); return false }
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  markNotificationsRead: async () => {
    await call(api().notifications.markAllRead())
    set((s) => ({ notifications: s.notifications.map((n) => ({ ...n, read: true })) }))
  }
}))
