import { QueryClient } from '@tanstack/react-query'
import type { Err } from '@/lib/types'

/** An API error: {"error":{code,message,fix?}, "errors"?: [rizome engine errors]} from the backend. */
export class ApiError extends Error {
  status: number
  code: string
  fix?: string
  errors?: Err[]
  constructor(status: number, code: string, message: string, fix?: string, errors?: Err[]) {
    super(message)
    this.status = status
    this.code = code
    this.fix = fix
    this.errors = errors
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'include',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const e = data?.error
    throw new ApiError(res.status, e?.code ?? 'HTTP_' + res.status, e?.message ?? res.statusText, e?.fix, data?.errors ?? undefined)
  }
  return data as T
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: (path: string) => request<void>('DELETE', path),
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
    },
  },
})

/** Human-readable message for any thrown error. */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) return e.fix ? `${e.message} — ${e.fix}` : e.message
  return e instanceof Error ? e.message : String(e)
}
