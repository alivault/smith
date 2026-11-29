/**
 * HTTP calls to a Smith server. Smith has no app token: a Smith on
 * 127.0.0.1 takes requests for a loopback or Tailscale (`*.ts.net`) host,
 * and a Smith on another address takes all hosts; the network (Tailscale,
 * firewall) controls who can reach it. See
 * `apps/smith/server/src/security.ts`. A native client sends no `Origin`
 * header, so the cross-origin check does not apply.
 */
import type { Health } from "./types"

export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** A server URL without a trailing slash; adds http(s) when it is missing. */
export function normalizeServerUrl(input: string) {
  let value = input.trim()
  if (!value) return ""
  if (!/^https?:\/\//i.test(value)) {
    const local = /^(localhost|127\.|10\.|192\.168\.|\[?::1)/i.test(value)
    value = `${local ? "http" : "https"}://${value}`
  }
  return value.replace(/\/+$/, "")
}

export function buildUrl(
  server: string,
  path: string,
  query: Record<string, string | string[] | undefined> = {}
) {
  const params: string[] = []
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined) continue
    for (const item of Array.isArray(value) ? value : [value])
      params.push(`${encodeURIComponent(key)}=${encodeURIComponent(item)}`)
  }
  return `${server}${path}${params.length ? `?${params.join("&")}` : ""}`
}

async function request<T>(
  url: string,
  init: RequestInit & { timeoutMs?: number } = {}
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 20_000)
  try {
    const response = await fetch(url, { ...init, signal: controller.signal })
    const text = await response.text()
    let body: unknown
    try {
      body = text ? JSON.parse(text) : {}
    } catch {
      throw new ApiError(
        response.status,
        response.ok
          ? "The server did not answer with JSON. Is this a Smith server?"
          : `HTTP ${response.status}`
      )
    }
    const record = body as { ok?: boolean; error?: string }
    if (!response.ok || record.ok === false)
      throw new ApiError(
        response.status,
        record.error ?? `HTTP ${response.status}`
      )
    return body as T
  } catch (error) {
    if (error instanceof ApiError) throw error
    if (controller.signal.aborted)
      throw new ApiError(0, "The server did not answer in time.")
    throw new ApiError(
      0,
      error instanceof Error ? error.message : "Could not reach the server."
    )
  } finally {
    clearTimeout(timer)
  }
}

export function apiGet<T>(
  server: string,
  path: string,
  query?: Record<string, string | string[] | undefined>,
  timeoutMs?: number
) {
  return request<T>(buildUrl(server, path, query), {
    headers: { accept: "application/json" },
    ...(timeoutMs ? { timeoutMs } : {}),
  })
}

export function apiPost<T>(
  server: string,
  path: string,
  body: unknown = {},
  query?: Record<string, string | string[] | undefined>
) {
  return request<T>(buildUrl(server, path, query), {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  })
}

export function apiDelete<T = { ok: boolean }>(
  server: string,
  path: string,
  query?: Record<string, string | string[] | undefined>
) {
  return request<T>(buildUrl(server, path, query), {
    method: "DELETE",
    headers: { accept: "application/json" },
  })
}

export function checkHealth(server: string) {
  return apiGet<Health>(server, "/api/system/health", undefined, 8_000)
}
