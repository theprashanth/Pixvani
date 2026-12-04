import m001 from './001_initial.sql?raw'

export interface Migration { version: number; name: string; sql: string }

/** Ordered, append-only list. Never edit a shipped migration; add a new one. */
export const MIGRATIONS: Migration[] = [{ version: 1, name: 'initial', sql: m001 }]
