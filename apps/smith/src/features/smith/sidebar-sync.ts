import { emitSmithEvent } from "@/features/smith/agent/events"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import {
  COLLAPSED_PROJECTS_STORAGE_KEY,
  PINNED_AGENTS_STORAGE_KEY,
  PIN_ORDER_STORAGE_KEY,
  SIDEBAR_PROJECTS_STORAGE_KEY,
  machineLocalStorageGetItem,
  machineLocalStorageSetItem,
  readStoredCollapsedProjects,
  readStoredPinOrder,
  readStoredPinnedAgentKeys,
  readStoredSidebarProjects,
} from "@/lib/smith"
import type { SidebarStateEvent, SidebarStateSnapshot } from "@/lib/smith/api"
import { setLocalStorageWriteListener } from "@/lib/smith/storage"

export type SidebarSyncField =
  | "projects"
  | "pinnedAgentKeys"
  | "collapsedProjects"
  | "pinOrder"

const FIELD_BY_KEY: Record<string, SidebarSyncField> = {
  [SIDEBAR_PROJECTS_STORAGE_KEY]: "projects",
  [PINNED_AGENTS_STORAGE_KEY]: "pinnedAgentKeys",
  [COLLAPSED_PROJECTS_STORAGE_KEY]: "collapsedProjects",
  [PIN_ORDER_STORAGE_KEY]: "pinOrder",
}

const KEY_BY_FIELD: Record<SidebarSyncField, string> = {
  projects: SIDEBAR_PROJECTS_STORAGE_KEY,
  pinnedAgentKeys: PINNED_AGENTS_STORAGE_KEY,
  collapsedProjects: COLLAPSED_PROJECTS_STORAGE_KEY,
  pinOrder: PIN_ORDER_STORAGE_KEY,
}

const MERGED_STORAGE_KEY = "smith-sidebar-state-merged"
const FLUSH_DELAY_MS = 150
const RETRY_DELAY_MS = 5000

type SidebarStateResponse = SidebarStateSnapshot & { ok: true }

const SYNC_FIELDS = Object.keys(KEY_BY_FIELD) as Array<SidebarSyncField>

const clientId =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`

class MachineSidebarSync {
  readonly machineId: string
  #contextId = ""
  #started = false
  #ready = false
  #applyingRemote = false
  #lastRevision = -1
  #pendingEvent: SidebarStateSnapshot | null = null
  #flushTimer: ReturnType<typeof setTimeout> | undefined
  #flushing = false
  readonly #dirty = new Set<SidebarSyncField>()
  readonly #sending = new Set<SidebarSyncField>()
  #base: Record<SidebarSyncField, unknown>

  constructor(machineId: string) {
    this.machineId = machineId
    this.#base = this.#readAllLocal()
  }

  #url() {
    return buildRequestUrl("/api/sidebar-state", {
      machineId: this.machineId,
      contextId: this.#contextId,
    })
  }

  #readLocal(field: SidebarSyncField) {
    if (field === "projects")
      return readStoredSidebarProjects(this.machineId).projects
    if (field === "pinnedAgentKeys")
      return readStoredPinnedAgentKeys(this.machineId)
    if (field === "pinOrder") return readStoredPinOrder(this.machineId)
    return readStoredCollapsedProjects(this.machineId)
  }

  #readAllLocal(): Record<SidebarSyncField, unknown> {
    return {
      projects: this.#readLocal("projects"),
      pinnedAgentKeys: this.#readLocal("pinnedAgentKeys"),
      collapsedProjects: this.#readLocal("collapsedProjects"),
      pinOrder: this.#readLocal("pinOrder"),
    }
  }

  onLocalWrite(key: string) {
    if (this.#applyingRemote) return
    const field = FIELD_BY_KEY[key]
    if (!field) return
    this.#dirty.add(field)
    if (this.#ready) this.#scheduleFlush(FLUSH_DELAY_MS)
  }

  #scheduleFlush(delay: number) {
    if (this.#flushTimer) clearTimeout(this.#flushTimer)
    this.#flushTimer = setTimeout(() => {
      this.#flushTimer = undefined
      void this.#flush()
    }, delay)
  }

  async #flush() {
    if (this.#flushing || this.#dirty.size === 0) return
    this.#flushing = true
    const fields = [...this.#dirty]
    this.#dirty.clear()
    for (const field of fields) this.#sending.add(field)
    const sent: Partial<Record<SidebarSyncField, unknown>> = {}
    const base: Partial<Record<SidebarSyncField, unknown>> = {}
    for (const field of fields) {
      sent[field] = this.#readLocal(field)
      base[field] = this.#base[field]
    }
    try {
      const state = await fetchJson<SidebarStateResponse>(this.#url(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientId, ...sent, base }),
      })
      this.#lastRevision = Math.max(this.#lastRevision, state.revision)
      const changed: Array<SidebarSyncField> = []
      for (const field of fields) {
        if (this.#dirty.has(field)) {
          this.#base[field] = sent[field]
          continue
        }
        this.#base[field] = state[field]
        if (this.#writeLocal(field, state[field])) changed.push(field)
      }
      this.#emitChanged(changed)
    } catch {
      for (const field of fields) this.#dirty.add(field)
      this.#scheduleFlush(RETRY_DELAY_MS)
    } finally {
      this.#sending.clear()
      this.#flushing = false
    }
    if (this.#dirty.size > 0 && !this.#flushTimer)
      this.#scheduleFlush(FLUSH_DELAY_MS)
  }

  #applyRemote(state: SidebarStateSnapshot, force = false) {
    if (!force && state.revision <= this.#lastRevision) return
    this.#lastRevision = state.revision
    const changed: Array<SidebarSyncField> = []
    for (const field of SYNC_FIELDS) {
      if (this.#dirty.has(field) || this.#sending.has(field)) continue
      this.#base[field] = state[field]
      if (this.#writeLocal(field, state[field])) changed.push(field)
    }
    this.#emitChanged(changed)
  }

  #writeLocal(field: SidebarSyncField, value: unknown) {
    if (value === undefined) return false
    const next = JSON.stringify(value)
    const key = KEY_BY_FIELD[field]
    if (machineLocalStorageGetItem(this.machineId, key) === next) return false
    this.#applyingRemote = true
    try {
      machineLocalStorageSetItem(this.machineId, key, next)
    } finally {
      this.#applyingRemote = false
    }
    return true
  }

  #emitChanged(changed: Array<SidebarSyncField>) {
    if (changed.length > 0)
      emitSmithEvent("smith:sidebar-state", {
        machineId: this.machineId,
        changed,
      })
  }

  async #load() {
    const state = await fetchJson<SidebarStateResponse>(this.#url())
    if (
      state.initialized &&
      machineLocalStorageGetItem(this.machineId, MERGED_STORAGE_KEY)
    ) {
      this.#applyRemote(state, true)
      return
    }
    this.#dirty.clear()
    const local = this.#readAllLocal()
    this.#base = { ...local }
    const merged = await fetchJson<SidebarStateResponse>(
      buildRequestUrl("/api/sidebar-state/merge", {
        machineId: this.machineId,
        contextId: this.#contextId,
      }),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientId, ...local }),
      }
    )
    machineLocalStorageSetItem(this.machineId, MERGED_STORAGE_KEY, "1")
    this.#applyRemote(merged, true)
  }

  start(contextId: string) {
    if (this.#started) return
    this.#started = true
    this.#contextId = contextId
    const attempt = async (): Promise<void> => {
      try {
        await this.#load()
      } catch {
        await new Promise((done) => setTimeout(done, RETRY_DELAY_MS))
        return attempt()
      }
      this.#ready = true
      if (this.#pendingEvent) this.#applyRemote(this.#pendingEvent)
      this.#pendingEvent = null
      if (this.#dirty.size > 0) this.#scheduleFlush(0)
    }
    void attempt()
  }

  handleEvent(event: SidebarStateEvent) {
    if (event.clientId === clientId) return
    if (!this.#ready) {
      if (!this.#pendingEvent || event.revision > this.#pendingEvent.revision)
        this.#pendingEvent = event
      return
    }
    this.#applyRemote(event)
  }

  refresh() {
    if (!this.#ready) return
    void fetchJson<SidebarStateResponse>(this.#url())
      .then((state) => {
        if (state.initialized) {
          this.#applyRemote(state, true)
          return
        }
        this.#base = {
          projects: [],
          pinnedAgentKeys: [],
          collapsedProjects: {},
          pinOrder: [],
        }
        for (const field of SYNC_FIELDS) this.#dirty.add(field)
        this.#scheduleFlush(0)
      })
      .catch(() => undefined)
  }
}

const syncs = new Map<string, MachineSidebarSync>()

function syncFor(machineId: string) {
  let sync = syncs.get(machineId)
  if (!sync) {
    sync = new MachineSidebarSync(machineId)
    syncs.set(machineId, sync)
  }
  return sync
}

let listening = false

export function startSidebarSync(machineId: string, contextId: string) {
  if (typeof window === "undefined") return
  if (!listening) {
    listening = true
    setLocalStorageWriteListener((key, keyMachineId) => {
      if (keyMachineId !== undefined) syncs.get(keyMachineId)?.onLocalWrite(key)
    })
  }
  syncFor(machineId).start(contextId)
}

export function handleSidebarStateEvent(
  machineId: string,
  event: SidebarStateEvent
) {
  syncFor(machineId).handleEvent(event)
}

export function refreshSidebarState(machineId: string) {
  syncFor(machineId).refresh()
}
