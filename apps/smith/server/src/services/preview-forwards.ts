import { basename } from "node:path"

import type { ReverseForwardInfo, ReverseForwards } from "./preview-reverse.ts"
import {
  LOCAL_MACHINE_ID,
  type HelperTunnel,
  type ListedServer,
  type PreviewServers,
  type PreviewTunnels,
} from "./preview-tunnel.ts"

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
    servers: Pick<PreviewServers, "get">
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

  async list(): Promise<ForwardsList> {
    const reverse = this.#reverse.list()
    const helper = this.#tunnels.helperTunnels()
    const targets = new Set([
      ...reverse.map((forward) => forward.targetId),
      ...helper.map((tunnel) => tunnel.machineId),
    ])
    const projects = new Map<string, Map<number, string>>()
    await Promise.all(
      [...targets].map(async (machineId) => {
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
