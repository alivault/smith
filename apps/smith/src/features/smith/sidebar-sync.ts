/**
 * Sync the sidebar layout across devices: the added projects in order, the
 * pinned agents, the collapsed projects, and the order of the pins. Each machine's server keeps
 * the shared copy of that machine. Local storage stays the copy that the UI
 * reads, so the sidebar shows at once when the page opens.
 *
 * All writes to the synced keys go through `machineLocalStorageSetItem`, so
 * this module sees each change without changes at the call sites. A change
 * from another device goes into local storage, and then a
 * `smith:sidebar-state` event tells the stores of that machine to read it
 * again.
 *
 * A page never sends a whole list in place of the server's list. It sends
 * its new value with `base`, the value that it made the change from (the
 * last value that it had from the server), and the server applies only the
 * page's own operations: added, removed, and moved entries. So a page that
 * changes a list before its first read of the server (for example, it adds
 * the project of the agent that it opens) does not remove the projects that
 * it did not see. The answer is the server's list, and it goes into local
 * storage.
 *
 * There is one sync for each machine, so several machines can sync at the
 * same time.
 */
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

/** Set after this browser added its own lists to the shared state once. */
const MERGED_STORAGE_KEY = "smith-sidebar-state-merged"
const FLUSH_DELAY_MS = 150
const RETRY_DELAY_MS = 5000

type SidebarStateResponse = SidebarStateSnapshot & { ok: true }

const SYNC_FIELDS = Object.keys(KEY_BY_FIELD) as Array<SidebarSyncField>

/** Identifies this page, so it can skip the events of its own changes. */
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
  /** Fields that a request now sends; a read must not overwrite them. */
  readonly #sending = new Set<SidebarSyncField>()
  /**
   * For each field, the value that local changes start from: the last value
   * from the server, or the stored value before the first read.
   */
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
      // The server's value can have more than this page sent: show it. A
      // field that changed again meanwhile starts from the value sent.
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
      // Send it again later; a newer local change replaces the old value.
      for (const field of fields) this.#dirty.add(field)
      this.#scheduleFlush(RETRY_DELAY_MS)
    } finally {
      this.#sending.clear()
      this.#flushing = false
    }
    if (this.#dirty.size > 0 && !this.#flushTimer)
      this.#scheduleFlush(FLUSH_DELAY_MS)
  }

  /**
   * Write the shared state to local storage, except fields with local
   * changes. Events skip old revisions. A fresh read (`force`) is always
   * current, also when the server started again with a lower revision.
   */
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

  /** Write a value from the server. Returns whether it changed. */
  #writeLocal(field: SidebarSyncField, value: unknown) {
    // An older server does not know the field: keep the value of this browser.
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
    // The first sync of this browser: add its own lists to the shared state.
    // The merge only adds, so the server has the lists sent: changes made
    // while it runs start from them.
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
      // Send the changes made while the first load ran, as operations on
      // the shared state.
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
        // The server lost its copy: send this page's copy again, as added
        // to empty lists.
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

/** Start the sync of a machine once per page. Safe to call again. */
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

/** Apply a `sidebar_state` event from the event stream of a machine. */
export function handleSidebarStateEvent(
  machineId: string,
  event: SidebarStateEvent
) {
  syncFor(machineId).handleEvent(event)
}

/**
 * Read the shared state of a machine again, for example after its event
 * stream reconnects.
 */
export function refreshSidebarState(machineId: string) {
  syncFor(machineId).refresh()
}
