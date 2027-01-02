import { randomUUID } from "node:crypto"
import { realpath, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, isAbsolute, resolve } from "node:path"

import { parseAgentId } from "../core/agents.ts"
import type { SidebarState, SidebarStateData } from "../core/sidebar-state.ts"
import { ApiError, type Router } from "../http.ts"
import { LOCAL_MACHINE_ID } from "../machines/profiles.ts"

export const SIDEBAR_ACTIONS = [
  "list",
  "add",
  "remove",
  "move",
  "collapse",
  "expand",
  "pin",
  "unpin",
  "show",
] as const

export type SidebarAction = (typeof SIDEBAR_ACTIONS)[number]

export const SIDEBAR_CHANGE_ACTION = "sidebar.change"

export type SidebarRequest = {
  action: SidebarAction
  path?: string
  agent?: string
  to?: number
  before?: string
  after?: string
  top?: boolean
  bottom?: boolean
  open?: boolean
  cwd?: string
}

export type SidebarProjectInfo = {
  position: number
  path: string
  label: string
  collapsed: boolean
  agents: number
  running: number
  waiting: number
}

export type SidebarPinnedInfo = {
  key: string
  agentId?: string
  title?: string
  project?: string
}

export type SidebarListResult = {
  action: "list"
  projects: SidebarProjectInfo[]
  pinned: SidebarPinnedInfo[]
  revision: number
}

export type SidebarChangeResult = {
  action: Exclude<SidebarAction, "list" | "show">
  changed: boolean
  message: string
  projects: string[]
  revision: number
}

export type SidebarShowResult = {
  action: "show"
  clients: number
  project?: string
  agentId?: string
  message: string
}

export type SidebarResult =
  | SidebarListResult
  | SidebarChangeResult
  | SidebarShowResult

export type UiShowEvent = {
  type: "ui_show"
  id: string
  machineId: string
  project?: string
  agentId?: string
}

export type SidebarAgentInfo = {
  id: string
  title: string
  project: string
  busy: boolean
  needsInput: boolean
}

export type SidebarAgentSource = {
  list(): SidebarAgentInfo[]
  find(id: string): SidebarAgentInfo | undefined
}

type RemoteMachine = {
  profile: { id: string; label: string }
  online: boolean
  state: string
  request(
    method: string,
    path: string,
    options?: { body?: unknown; timeoutMs?: number }
  ): Promise<unknown>
}

export type SidebarMachines = {
  find(idOrLabel: string): RemoteMachine | undefined
  list(): Array<{ label: string }>
}

export function isSidebarAction(value: unknown): value is SidebarAction {
  return (
    typeof value === "string" &&
    (SIDEBAR_ACTIONS as readonly string[]).includes(value)
  )
}

export function parseSidebarRequest(
  body: Record<string, unknown>
): SidebarRequest {
  if (!isSidebarAction(body.action))
    throw new ApiError(
      400,
      `action must be one of: ${SIDEBAR_ACTIONS.join(", ")}`
    )
  const text = (key: string) =>
    typeof body[key] === "string" && body[key].trim()
      ? body[key].trim()
      : undefined
  const flag = (key: string) => body[key] === true
  const request: SidebarRequest = { action: body.action }
  for (const key of ["path", "agent", "before", "after", "cwd"] as const) {
    const value = text(key)
    if (value) request[key] = value
  }
  for (const key of ["top", "bottom", "open"] as const)
    if (flag(key)) request[key] = true
  if (body.to !== undefined && body.to !== null) {
    const to = Number(body.to)
    if (!Number.isInteger(to) || to < 1)
      throw new ApiError(400, "to must be a whole number from 1")
    request.to = to
  }
  return request
}

function expandHome(path: string) {
  return path === "~" || path.startsWith("~/")
    ? `${homedir()}${path.slice(1)}`
    : path
}

const LOCAL_PIN_PREFIX = `${LOCAL_MACHINE_ID}\n`

export function pinKey(agentId: string) {
  return `path:smith:${agentId}`
}

export function agentOfPinKey(key: string) {
  const value = key.startsWith("path:")
    ? key.slice(5)
    : key.startsWith("id:")
      ? key.slice(3)
      : key
  return parseAgentId(value)
}

type Placement = {
  to?: number
  before?: string
  after?: string
  top?: boolean
  bottom?: boolean
}

export class SidebarService {
  readonly #state: SidebarState
  readonly #agents: SidebarAgentSource
  readonly #events: {
    push(payload: { type: string; [key: string]: unknown }): unknown
  }
  readonly #machines: (() => SidebarMachines | undefined) | undefined
  readonly #showListeners = new Set<(event: UiShowEvent) => void>()

  constructor(options: {
    state: SidebarState
    agents: SidebarAgentSource
    events: { push(payload: { type: string; [key: string]: unknown }): unknown }
    machines?: () => SidebarMachines | undefined
  }) {
    this.#state = options.state
    this.#agents = options.agents
    this.#events = options.events
    this.#machines = options.machines
  }

  onShow(listener: (event: UiShowEvent) => void) {
    this.#showListeners.add(listener)
    return () => {
      this.#showListeners.delete(listener)
    }
  }

  emitShow(event: Omit<UiShowEvent, "type" | "id">) {
    const payload: UiShowEvent = { type: "ui_show", id: randomUUID(), ...event }
    let count = 0
    for (const listener of this.#showListeners) {
      try {
        listener(payload)
        count += 1
      } catch (error) {
        console.warn("[smith] ui_show listener failed:", error)
      }
    }
    return count
  }

  async run(request: SidebarRequest, machine?: string): Promise<SidebarResult> {
    const remote = this.#remote(machine, request.agent)
    if (!remote) return this.runLocal(request)
    const { connection, agent } = remote
    const { cwd: _cwd, ...rest } = request
    let result: SidebarResult
    try {
      result = (await connection.request("POST", "/api/sidebar/action", {
        body: { ...rest, ...(agent ? { agent } : {}) },
      })) as SidebarResult
    } catch (error) {
      const status = (error as { status?: number }).status
      if (status === 404)
        throw new ApiError(
          502,
          `${connection.profile.label} runs an older Smith without the sidebar routes. Update it (smith machine update ${connection.profile.label}).`
        )
      throw new ApiError(
        status && status >= 400 && status < 500 ? status : 502,
        error instanceof Error ? error.message : String(error)
      )
    }
    if (result.action === "show") {
      const clients = this.emitShow({
        machineId: connection.profile.id,
        ...(result.project ? { project: result.project } : {}),
        ...(result.agentId ? { agentId: result.agentId } : {}),
      })
      const total = result.clients + clients
      return {
        ...result,
        clients: total,
        message: showMessage(result, total, connection.profile.label),
      }
    }
    return result
  }

  #remote(machine: string | undefined, agent: string | undefined) {
    const prefixed = agent ? /^([^:\s]+):(.+)$/.exec(agent.trim()) : null
    const machines = this.#machines?.()
    const name =
      machine?.trim() ||
      (prefixed &&
      prefixed[1] !== "smith" &&
      prefixed[1] !== "path" &&
      machines?.find(prefixed[1]!)
        ? prefixed[1]
        : undefined)
    if (!name || name === LOCAL_MACHINE_ID) {
      return undefined
    }
    const connection = machines?.find(name)
    if (!connection) {
      const known = machines?.list().map((entry) => entry.label) ?? []
      throw new ApiError(
        404,
        `Unknown machine: ${name}.${known.length ? ` Machines: ${known.join(", ")}.` : " This Smith has no other machines."}`
      )
    }
    if (!connection.online)
      throw new ApiError(
        503,
        `${connection.profile.label} is ${connection.state}. Try again when it is online.`
      )
    const agentId =
      prefixed && machines?.find(prefixed[1]!) === connection
        ? prefixed[2]
        : agent
    return { connection, agent: agentId }
  }

  async listedMatch(input: string, cwd?: string, listed = true) {
    const path = this.resolvePath(input, cwd, listed)
    const projects = this.#state.snapshot().projects
    if (projects.includes(path)) return path
    const real = (dir: string) => realpath(dir).catch(() => dir)
    const target = await real(path)
    for (const project of projects)
      if ((await real(project)) === target) return project
    return path
  }

  async runLocal(input: SidebarRequest): Promise<SidebarResult> {
    const request = { ...input }
    if (request.path)
      request.path = await this.listedMatch(
        request.path,
        request.cwd,
        request.action !== "add"
      )
    if (request.before)
      request.before = await this.listedMatch(request.before, request.cwd)
    if (request.after)
      request.after = await this.listedMatch(request.after, request.cwd)
    switch (request.action) {
      case "list":
        return this.list()
      case "add":
        return this.add(this.#needPath(request), request, request.cwd)
      case "remove":
        return this.remove(this.#needPath(request), request.cwd)
      case "move":
        return this.move(this.#needPath(request), request, request.cwd)
      case "collapse":
      case "expand":
        return this.setCollapsed(
          this.#needPath(request),
          request.action === "collapse",
          request.cwd
        )
      case "pin":
      case "unpin":
        return this.setPinned(
          this.#needAgent(request),
          request.action === "pin"
        )
      case "show":
        return this.show(request)
    }
  }

  #needPath(request: SidebarRequest) {
    if (!request.path)
      throw new ApiError(400, `${request.action} needs path: a project folder`)
    return request.path
  }

  #needAgent(request: SidebarRequest) {
    if (!request.agent)
      throw new ApiError(400, `${request.action} needs agent: an agent ID`)
    return request.agent
  }

  list(): SidebarListResult {
    const state = this.#state.snapshot()
    const agents = this.#agents.list()
    const byProject = new Map<string, SidebarAgentInfo[]>()
    for (const agent of agents) {
      const list = byProject.get(agent.project) ?? []
      list.push(agent)
      byProject.set(agent.project, list)
    }
    const byId = new Map(agents.map((agent) => [agent.id, agent]))
    return {
      action: "list",
      projects: state.projects.map((path, index) => {
        const own = byProject.get(path) ?? []
        return {
          position: index + 1,
          path,
          label: basename(path) || path,
          collapsed: Boolean(state.collapsedProjects[path]),
          agents: own.length,
          running: own.filter((agent) => agent.busy).length,
          waiting: own.filter((agent) => agent.needsInput).length,
        }
      }),
      pinned: state.pinnedAgentKeys.map((key) => {
        const id = agentOfPinKey(key)
        const agent = id ? (byId.get(id) ?? this.#agents.find(id)) : undefined
        return {
          key,
          ...(id ? { agentId: agent?.id ?? id } : {}),
          ...(agent ? { title: agent.title, project: agent.project } : {}),
        }
      }),
      revision: state.revision,
    }
  }

  resolvePath(input: string, cwd?: string, listed = true) {
    const text = input.trim()
    if (!text) throw new ApiError(400, "The path is empty")
    const projects = this.#state.snapshot().projects
    if (projects.includes(text)) return text
    const expanded = expandHome(text)
    if (isAbsolute(expanded)) return resolve(expanded)
    if (listed && !text.includes("/")) {
      const named = projects.filter((project) => basename(project) === text)
      if (named.length === 1) return named[0]!
      if (named.length > 1)
        throw new ApiError(
          400,
          `More than one project is named ${text}: ${named.join(", ")}. Give the full path.`
        )
    }
    if (cwd) return resolve(cwd, expanded)
    throw new ApiError(
      400,
      `${text} is not a listed project. Give an absolute path.`
    )
  }

  followReplacedAgents(currentId: (id: string) => string | undefined) {
    const currentKey = (key: string) => {
      const id = agentOfPinKey(key)
      const current = id && currentId(id)
      return current && current !== id ? pinKey(current) : key
    }
    const currentKeys = (keys: string[]) => [...new Set(keys.map(currentKey))]
    const { state, changed } = this.#state.apply((current) => {
      const pinnedAgentKeys = currentKeys(current.pinnedAgentKeys)
      if (pinnedAgentKeys.join() === current.pinnedAgentKeys.join())
        return undefined
      const pinOrder = current.pinOrder.map((place) =>
        place.startsWith(LOCAL_PIN_PREFIX)
          ? `${LOCAL_PIN_PREFIX}${currentKey(place.slice(LOCAL_PIN_PREFIX.length))}`
          : place
      )
      return { ...current, pinnedAgentKeys, pinOrder: [...new Set(pinOrder)] }
    })
    if (changed)
      this.#events.push({ type: "sidebar_state", ...state, clientId: "" })
  }

  #listedPath(input: string, cwd?: string) {
    const path = this.resolvePath(input, cwd)
    if (!this.#state.snapshot().projects.includes(path))
      throw new ApiError(404, `${path} is not in the sidebar.`)
    return path
  }

  #change(
    action: SidebarChangeResult["action"],
    change: (current: SidebarStateData) => SidebarStateData | undefined,
    message: (changed: boolean) => string
  ): SidebarChangeResult {
    const { state, changed } = this.#state.apply(change)
    if (changed)
      this.#events.push({ type: "sidebar_state", ...state, clientId: "" })
    return {
      action,
      changed,
      message: message(changed),
      projects: state.projects,
      revision: state.revision,
    }
  }

  #placeIndex(list: string[], placement: Placement, cwd?: string) {
    const given = [
      placement.to !== undefined,
      Boolean(placement.before),
      Boolean(placement.after),
      Boolean(placement.top),
      Boolean(placement.bottom),
    ].filter(Boolean).length
    if (given > 1)
      throw new ApiError(
        400,
        "Give only one place: to, before, after, top, or bottom."
      )
    if (placement.top) return 0
    if (placement.bottom) return list.length
    if (placement.to !== undefined)
      return Math.min(Math.max(placement.to - 1, 0), list.length)
    const anchor = placement.before ?? placement.after
    if (anchor) {
      const path = this.resolvePath(anchor, cwd)
      const index = list.indexOf(path)
      if (index < 0)
        throw new ApiError(
          404,
          `${path} is not in the sidebar (or it is the project that moves).`
        )
      return placement.before ? index : index + 1
    }
    return undefined
  }

  async add(
    input: string,
    placement: Placement = {},
    cwd?: string
  ): Promise<SidebarChangeResult> {
    const path = await this.listedMatch(input, cwd, false)
    const info = await stat(path).catch(() => undefined)
    if (!info) throw new ApiError(404, `No folder at ${path} on this machine.`)
    if (!info.isDirectory()) throw new ApiError(400, `${path} is not a folder.`)
    const label = basename(path) || path
    let already = false
    return this.#change(
      "add",
      (current) => {
        already = current.projects.includes(path)
        const rest = current.projects.filter((entry) => entry !== path)
        const index = this.#placeIndex(rest, placement, cwd)
        if (already && index === undefined) return undefined
        const at = index ?? rest.length
        const projects = [...rest.slice(0, at), path, ...rest.slice(at)]
        if (projects.join("\0") === current.projects.join("\0"))
          return undefined
        return { ...current, projects }
      },
      (changed) =>
        already
          ? changed
            ? `${label} was in the sidebar already; it moved to place ${this.#position(path)}.`
            : `${label} (${path}) is in the sidebar already, at place ${this.#position(path)}.`
          : `Added ${label} (${path}) to the sidebar at place ${this.#position(path)}.`
    )
  }

  #position(path: string) {
    return this.#state.snapshot().projects.indexOf(path) + 1
  }

  remove(input: string, cwd?: string): SidebarChangeResult {
    const path = this.resolvePath(input, cwd)
    return this.#change(
      "remove",
      (current) => {
        if (!current.projects.includes(path)) return undefined
        const collapsedProjects = { ...current.collapsedProjects }
        delete collapsedProjects[path]
        return {
          ...current,
          projects: current.projects.filter((entry) => entry !== path),
          collapsedProjects,
        }
      },
      (changed) =>
        changed
          ? `Removed ${path} from the sidebar. Its folder and agents stay; add it again to show it.`
          : `${path} is not in the sidebar; nothing changed.`
    )
  }

  move(input: string, placement: Placement, cwd?: string) {
    const path = this.#listedPath(input, cwd)
    return this.#change(
      "move",
      (current) => {
        if (!current.projects.includes(path))
          throw new ApiError(404, `${path} is not in the sidebar.`)
        const rest = current.projects.filter((entry) => entry !== path)
        const index = this.#placeIndex(rest, placement, cwd)
        if (index === undefined)
          throw new ApiError(
            400,
            "move needs a place: to, before, after, top, or bottom."
          )
        const projects = [...rest.slice(0, index), path, ...rest.slice(index)]
        if (projects.join("\0") === current.projects.join("\0"))
          return undefined
        return { ...current, projects }
      },
      () =>
        `${basename(path) || path} is at place ${this.#position(path)} of ${this.#state.snapshot().projects.length}.`
    )
  }

  setCollapsed(input: string, collapsed: boolean, cwd?: string) {
    const path = this.#listedPath(input, cwd)
    return this.#change(
      collapsed ? "collapse" : "expand",
      (current) => {
        if (Boolean(current.collapsedProjects[path]) === collapsed)
          return undefined
        const collapsedProjects = { ...current.collapsedProjects }
        if (collapsed) collapsedProjects[path] = true
        else delete collapsedProjects[path]
        return { ...current, collapsedProjects }
      },
      (changed) =>
        `${basename(path) || path} is ${collapsed ? "collapsed" : "expanded"}${changed ? "" : " already"}.`
    )
  }

  setPinned(input: string, pinned: boolean) {
    const requested = parseAgentId(input.replace(/^local:/, ""))
    if (!requested) throw new ApiError(400, "The agent ID is empty")
    const agent = this.#agents.find(requested)
    if (pinned && !agent) throw new ApiError(404, `Unknown agent: ${requested}`)
    const id = agent?.id ?? requested
    return this.#change(
      pinned ? "pin" : "unpin",
      (current) => {
        const has = current.pinnedAgentKeys.some(
          (key) => agentOfPinKey(key) === id
        )
        if (has === pinned) return undefined
        return {
          ...current,
          pinnedAgentKeys: pinned
            ? [pinKey(id), ...current.pinnedAgentKeys]
            : current.pinnedAgentKeys.filter(
                (key) => agentOfPinKey(key) !== id
              ),
        }
      },
      (changed) =>
        `${id} is ${pinned ? "pinned" : "not pinned"}${changed ? "" : " already"}.`
    )
  }

  show(request: SidebarRequest): SidebarShowResult {
    let project: string | undefined
    let agentId: string | undefined
    if (request.agent) {
      const requested = parseAgentId(request.agent.replace(/^local:/, ""))
      const agent = requested ? this.#agents.find(requested) : undefined
      if (!agent) throw new ApiError(404, `Unknown agent: ${request.agent}`)
      agentId = agent.id
      project = agent.project
      if (!this.#state.snapshot().projects.includes(project))
        project = undefined
    } else if (request.path) {
      project = this.#listedPath(request.path, request.cwd)
      if (request.open)
        agentId = this.#agents
          .list()
          .find((agent) => agent.project === project)?.id
    } else {
      throw new ApiError(400, "show needs path (a project) or agent")
    }
    const clients = this.emitShow({
      machineId: LOCAL_MACHINE_ID,
      ...(project ? { project } : {}),
      ...(agentId ? { agentId } : {}),
    })
    const result = {
      action: "show" as const,
      clients,
      ...(project ? { project } : {}),
      ...(agentId ? { agentId } : {}),
    }
    return { ...result, message: showMessage(result, clients) }
  }
}

export function addSidebarRoutes(router: Router, service: SidebarService) {
  router.post("/api/sidebar/action", async (request) => {
    const body = await request.body<Record<string, unknown>>()
    const machine =
      typeof body.machine === "string" && body.machine.trim()
        ? body.machine.trim()
        : undefined
    return {
      ok: true,
      ...(await service.run(parseSidebarRequest(body), machine)),
    }
  })
}

function showMessage(
  result: { project?: string; agentId?: string },
  clients: number,
  machine?: string
) {
  const what = result.agentId
    ? `agent ${machine ? `${machine}:` : ""}${result.agentId}`
    : `project ${result.project}`
  if (clients === 0) return `No Smith page is open, so nothing showed ${what}.`
  return `Showed ${what} in ${clients} open Smith page${clients === 1 ? "" : "s"}.`
}

export { formatSidebarList, formatSidebarResult } from "./sidebar-format.ts"
