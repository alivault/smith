/**
 * The hub's list of forwarded ports, for the machines palette
 * (`GET /api/preview/forwards`): the reverse forwards to client machines
 * (`preview-reverse.ts`) and the open tunnels of `smith forward`
 * (`preview-tunnel.ts`). It tells its listeners about a change, at most
 * one time in the throttle time, so that the page can load the list again
 * (the `preview_forwards` event on `/api/machines/events`).
 */
import { basename } from "node:path"

import type { ReverseForwardInfo, ReverseForwards } from "./preview-reverse.ts"
import {
  LOCAL_MACHINE_ID,
  type HelperTunnel,
  type ListedServer,
  type PreviewServers,
  type PreviewTunnels,
} from "./preview-tunnel.ts"

/** The event that tells the page to load the list again. */
export const PREVIEW_FORWARDS_EVENT = "preview_forwards"
const DEFAULT_THROTTLE_MS = 1000

export type ForwardsList = {
  reverse: (ReverseForwardInfo & { project?: string })[]
  helper: (HelperTunnel & { machineLabel: string; project?: string })[]
}

export class PreviewForwardsStatus {
  readonly #reverse: Pick<ReverseForwards, "list" | "onChange">
  readonly #tunnels: Pick<
    PreviewTunnels,
    "helperTunnels" | "onChange" | "serversOf"
  >
  readonly #servers: Pick<PreviewServers, "get">
  readonly #label: (machineId: string) => string
  readonly #throttleMs: number
  readonly #listeners = new Set<() => void>()
  readonly #stops: (() => void)[]
  #lastSent = 0
  #timer: NodeJS.Timeout | undefined

  constructor(options: {
    reverse: Pick<ReverseForwards, "list" | "onChange">
    tunnels: Pick<PreviewTunnels, "helperTunnels" | "onChange" | "serversOf">
    /** The hub's own dev servers. */
    servers: Pick<PreviewServers, "get">
    /** The label of a machine. */
    label: (machineId: string) => string
    throttleMs?: number
  }) {
    this.#reverse = options.reverse
    this.#tunnels = options.tunnels
    this.#servers = options.servers
    this.#label = options.label
    this.#throttleMs = options.throttleMs ?? DEFAULT_THROTTLE_MS
    const changed = () => this.#changed()
    this.#stops = [
      this.#reverse.onChange(changed),
      this.#tunnels.onChange(changed),
    ]
  }

  /** The forwards now, with the project of each dev server when known. */
  async list(): Promise<ForwardsList> {
    const reverse = this.#reverse.list()
    const helper = this.#tunnels.helperTunnels()
    const targets = new Set([
      ...reverse.map((forward) => forward.targetId),
      ...helper.map((tunnel) => tunnel.machineId),
    ])
    // The project of each port: the hub's list, or the machine's.
    const projects = new Map<string, Map<number, string>>()
    await Promise.all(
      [...targets].map(async (machineId) => {
        // The hub's own list needs no listen check.
        const ports = [
          ...reverse
            .filter((forward) => forward.targetId === machineId)
            .map((forward) => forward.port),
          ...helper
            .filter((tunnel) => tunnel.machineId === machineId)
            .map((tunnel) => tunnel.port),
        ]
        const servers: Pick<ListedServer, "port" | "cwd">[] =
          machineId === LOCAL_MACHINE_ID
            ? ports.flatMap((port) => {
                const server = this.#servers.get(port)
                return server ? [server] : []
              })
            : await this.#tunnels.serversOf(machineId)
        projects.set(
          machineId,
          new Map(
            servers
              .filter((server) => server.cwd)
              .map((server) => [server.port, basename(server.cwd)])
          )
        )
      })
    )
    const project = (machineId: string, port: number) => {
      const name = projects.get(machineId)?.get(port)
      return name ? { project: name } : {}
    }
    return {
      reverse: reverse.map(({ open: _open, ...forward }) => ({
        ...forward,
        ...project(forward.targetId, forward.port),
      })),
      helper: helper.map((tunnel) => ({
        ...tunnel,
        machineLabel: this.#label(tunnel.machineId),
        ...project(tunnel.machineId, tunnel.port),
      })),
    }
  }

  /**
   * Called after a change: at once, then at most one time in the throttle
   * time (the last change always comes).
   */
  subscribe(listener: () => void) {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  #changed() {
    if (this.#timer) return
    const wait = this.#lastSent + this.#throttleMs - Date.now()
    if (wait <= 0) {
      this.#send()
      return
    }
    this.#timer = setTimeout(() => {
      this.#timer = undefined
      this.#send()
    }, wait)
    this.#timer.unref()
  }

  #send() {
    this.#lastSent = Date.now()
    for (const listener of this.#listeners)
      try {
        listener()
      } catch (error) {
        console.error("[smith] forwards listener failed:", error)
      }
  }

  close() {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = undefined
    for (const stop of this.#stops) stop()
    this.#listeners.clear()
  }
}
