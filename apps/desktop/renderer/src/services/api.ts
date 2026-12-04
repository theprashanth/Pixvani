import type { Result } from '@shared/types'

export class ApiError extends Error {}

/** Unwraps a main-process Result, throwing a readable error on failure. */
export async function call<T>(p: Promise<Result<T>>): Promise<T> {
  const r = await p
  if (!r.ok) throw new ApiError(r.error)
  return r.data
}

export const api = () => window.pixvani
