/**
 * The forwarded ports of the hub, for the Machines dialog
 * (`GET /api/preview/forwards`, server/src/services/preview-forwards.ts):
 * the forwards of dev servers to localhost on client machines, and the open
 * tunnels of `smith forward`. The hub sends `preview_forwards` on
 * `/api/machines/events` after a change (`machine-store.ts`); the dialog
 * then loads the list again.
 */
import * as React from "react"

import { fetchJson } from "@/features/smith/app-shell-utils"
import { hubUrl } from "@/lib/smith/machine"

export type ReverseForwardRow = {
  clientId: string
  clientLabel: string
  targetId: string
  targetLabel: string
  port: number
  project?: string
  connections: number
  openedAt: number
  lastUsedAt: number
}

export type HelperTunnelRow = {
  machineId: string
  machineLabel: string
  port: number
  project?: string
  /** Open tunnels: one for each connection of the browser. */
  open: number
  since: number
  remote?: string
}

export type ForwardsList = {
  reverse: ReverseForwardRow[]
  helper: HelperTunnelRow[]
}

const EMPTY: ForwardsList = { reverse: [], helper: [] }

function record(value: unknown) {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : undefined
}

function text(value: unknown) {
  return typeof value === "string" ? value : ""
}

function count(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

function port(value: unknown) {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value > 0 &&
    value < 65536
    ? value
    : undefined
}

export function parseForwardsList(value: unknown): ForwardsList {
  const item = record(value)
  if (!item) return EMPTY
  const reverse = Array.isArray(item.reverse) ? item.reverse : []
  const helper = Array.isArray(item.helper) ? item.helper : []
  return {
    reverse: reverse.flatMap((entry): ReverseForwardRow[] => {
      const row = record(entry)
      const rowPort = port(row?.port)
      if (!row || rowPort === undefined || !text(row.clientId)) return []
      return [
        {
          clientId: text(row.clientId),
          clientLabel: text(row.clientLabel) || text(row.clientId),
          targetId: text(row.targetId),
          targetLabel: text(row.targetLabel) || text(row.targetId),
          port: rowPort,
          ...(text(row.project) ? { project: text(row.project) } : {}),
          connections: count(row.connections),
          openedAt: count(row.openedAt),
          lastUsedAt: count(row.lastUsedAt),
        },
      ]
    }),
    helper: helper.flatMap((entry): HelperTunnelRow[] => {
      const row = record(entry)
      const rowPort = port(row?.port)
      if (!row || rowPort === undefined) return []
      return [
        {
          machineId: text(row.machineId),
          machineLabel: text(row.machineLabel) || text(row.machineId),
          port: rowPort,
          ...(text(row.project) ? { project: text(row.project) } : {}),
          open: count(row.open),
          since: count(row.since),
          ...(text(row.remote) ? { remote: text(row.remote) } : {}),
        },
      ]
    }),
  }
}

function plural(value: number, one: string, many: string) {
  return `${value} ${value === 1 ? one : many}`
}

/** "idle 4 min", "idle 2 h", or "used now" under one minute. */
export function idleText(lastUsedAt: number, now: number) {
  const minutes = Math.floor(Math.max(0, now - lastUsedAt) / 60_000)
  if (minutes < 1) return "used now"
  if (minutes < 60) return `idle ${minutes} min`
  return `idle ${Math.floor(minutes / 60)} h`
}

/**
 * A reverse forward as one line:
 * `3000 · macbook-air ← MacBook-Pro · tiny-next · 2 connections · idle 4 min`.
 */
export function reverseRowText(row: ReverseForwardRow, now: number) {
  return [
    String(row.port),
    `${row.clientLabel} ← ${row.targetLabel}`,
    ...(row.project ? [row.project] : []),
    plural(row.connections, "connection", "connections"),
    idleText(row.lastUsedAt, now),
  ].join(" · ")
}

/**
 * A port of `smith forward` as one line:
 * `3000 · smith forward at 100.64.0.2 ← MacBook-Pro · tiny-next · 1 open tunnel`.
 */
export function helperRowText(row: HelperTunnelRow) {
  return [
    String(row.port),
    `smith forward${row.remote ? ` at ${row.remote}` : ""} ← ${row.machineLabel}`,
    ...(row.project ? [row.project] : []),
    plural(row.open, "open tunnel", "open tunnels"),
  ].join(" · ")
}

export async function fetchForwards() {
  return parseForwardsList(
    await fetchJson<unknown>(hubUrl("/api/preview/forwards"))
  )
}

/** Close the forward of a port on a client machine. */
export async function stopForward(clientId: string, port: number) {
  const response = await fetchJson<{ ok: boolean; error?: string }>(
    hubUrl("/api/preview/forwards"),
    {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId, port }),
    }
  )
  if (!response.ok) throw new Error(response.error || "Could not stop it")
}

const listeners = new Set<() => void>()

/** The hub sent `preview_forwards` (`machine-store.ts`). */
export function notifyForwardsChanged() {
  for (const listener of listeners) listener()
}

/**
 * The forwarded ports, loaded while `enabled` and again after each
 * `preview_forwards` event. `reload` loads them now.
 */
export function useForwards(enabled: boolean) {
  const [state, setState] = React.useState<{
    loaded: boolean
    list: ForwardsList
    error?: string
  }>({ loaded: false, list: EMPTY })
  const generation = React.useRef(0)
  const reload = React.useCallback(() => {
    const current = ++generation.current
    void fetchForwards().then(
      (list) => {
        if (current === generation.current) setState({ loaded: true, list })
      },
      (error: unknown) => {
        if (current === generation.current)
          setState((before) => ({
            ...before,
            loaded: true,
            error: error instanceof Error ? error.message : String(error),
          }))
      }
    )
  }, [])
  React.useEffect(() => {
    if (!enabled) return
    reload()
    listeners.add(reload)
    return () => {
      listeners.delete(reload)
    }
  }, [enabled, reload])
  return { ...state, reload }
}
