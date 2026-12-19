import type { RemoteTab, RemoteTarget, TabInfo } from "./protocol.ts"
import type { DebuggerApi } from "./tab-session.ts"

type BrowserTab = Partial<TabInfo> & {
  id?: number
  pendingUrl?: string
  status?: string
  discarded?: boolean
  incognito: boolean
}
export interface RemoteApi {
  queryTabs(): Promise<BrowserTab[]>
  getTab(id: number): Promise<BrowserTab>
  documentId(id: number, url: string): Promise<string | undefined>
}

type Snapshot = TabInfo & { id: number; documentId: string }
type Handle = {
  tab: Snapshot
  owner: string
  target: RemoteTarget
  expires: number
}

export function sameRequest(a: RemoteTarget, b: RemoteTarget) {
  return (
    a.machineId === b.machineId &&
    a.conversationId === b.conversationId &&
    a.at === b.at
  )
}

export function secureHub(hubUrl: string) {
  const { protocol, hostname } = new URL(hubUrl)
  return (
    protocol === "https:" ||
    (protocol === "http:" &&
      (hostname === "localhost" ||
        hostname === "[::1]" ||
        /^127\.\d+\.\d+\.\d+$/.test(hostname)))
  )
}

export async function deviceHash(token: string) {
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token))
    return undefined
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token)
  )
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, "0")
  ).join("")
}

export function allowedSite(url: URL, hub: string) {
  const host = url.hostname.replace(/\.$/, "")
  return (
    (url.protocol === "https:" || url.protocol === "http:") &&
    !url.username &&
    !url.password &&
    url.origin !== hub &&
    host !== "chromewebstore.google.com" &&
    host !== "chrome.google.com"
  )
}

function eligible(
  tab: BrowserTab,
  hub: string
): tab is BrowserTab & { id: number; url: string } {
  if (
    tab.id === undefined ||
    !tab.url ||
    tab.incognito ||
    tab.pendingUrl ||
    tab.discarded ||
    tab.status !== "complete"
  )
    return false
  try {
    return allowedSite(new URL(tab.url), hub)
  } catch {
    return false
  }
}

// Chrome sometimes uses a URL as the title. Keep query strings and fragments
// out of both the list and the hub's share metadata.
export function remoteInfo(tab: TabInfo): TabInfo {
  const url = new URL(tab.url).origin
  const title =
    tab.title
      .split(/[?#]/, 1)[0]!
      .replace(/[\u202a-\u202e\u2066-\u2069]/g, "")
      .trim()
      .slice(0, 200) || url
  return { title, url }
}

/** Ephemeral capabilities. Neither codes nor tab handles go to storage. */
export class RemoteTabs {
  #code?: { value: string; expires: number; attempts: number }
  readonly #handles = new Map<string, Handle>()
  readonly #reserved = new Set<number>()

  generate() {
    // Two minutes, five attempts across all callers, one use.
    const value = String(
      crypto.getRandomValues(new Uint32Array(1))[0]! % 100_000_000
    ).padStart(8, "0")
    this.#code = { value, expires: Date.now() + 120_000, attempts: 5 }
    return value
  }

  get expires() {
    return this.#code?.expires
  }

  consume(code?: string) {
    const current = this.#code
    if (!current) return false
    const valid = current.expires > Date.now() && code === current.value
    if (valid || --current.attempts === 0 || current.expires <= Date.now())
      this.#code = undefined
    return valid
  }

  reset() {
    this.#code = undefined
    this.#handles.clear()
  }

  invalidate(id: number) {
    for (const [key, entry] of this.#handles)
      if (entry.tab.id === id) this.#handles.delete(key)
  }

  prune(requests: RemoteTarget[]) {
    const now = Date.now()
    for (const [key, entry] of this.#handles) {
      if (
        entry.expires <= now ||
        !requests.some((request) => sameRequest(request, entry.target))
      )
        this.#handles.delete(key)
    }
  }

  reserved(id: number) {
    return this.#reserved.has(id)
  }

  async list(
    api: RemoteApi,
    owner: string,
    target: RemoteTarget,
    hub: string,
    current: () => boolean,
    busy: (id: number) => boolean
  ) {
    const snapshots = await Promise.all(
      (await api.queryTabs()).map(async (tab) => {
        if (!eligible(tab, hub) || busy(tab.id)) return
        const documentId = await api
          .documentId(tab.id, tab.url)
          .catch(() => undefined)
        if (!documentId) return
        return { id: tab.id, documentId, title: tab.title ?? "", url: tab.url }
      })
    )
    if (!current()) throw new Error("Expired")
    const now = Date.now()
    for (const [key, entry] of this.#handles) {
      if (
        entry.expires <= now ||
        (owner === entry.owner && sameRequest(target, entry.target))
      )
        this.#handles.delete(key)
    }
    const tabs: RemoteTab[] = []
    for (const tab of snapshots) {
      if (!tab || busy(tab.id)) continue
      const id = crypto.randomUUID()
      this.#handles.set(id, { tab, target, owner, expires: now + 60_000 })
      const { url: origin, title } = remoteInfo(tab)
      tabs.push({ id, origin, title })
    }
    return tabs
  }

  /** A successful commit transfers the attached debugger to the share, without
   * a detach/re-attach gap. No CDP traffic goes out until the hub binds it. */
  async attach(
    api: RemoteApi & DebuggerApi,
    owner: string,
    target: RemoteTarget,
    hub: string,
    key: string,
    current: () => boolean,
    busy: (id: number) => boolean,
    commit: (tab: Snapshot) => void
  ) {
    const handle = this.#handles.get(key)
    if (
      !handle ||
      handle.owner !== owner ||
      !sameRequest(handle.target, target)
    )
      throw new Error("Expired")
    const { tab } = handle
    if (this.reserved(tab.id) || busy(tab.id)) throw new Error("Busy")
    this.#reserved.add(tab.id)
    const verify = async () => {
      const [live, documentId] = await Promise.all([
        api.getTab(tab.id),
        api.documentId(tab.id, tab.url),
      ])
      if (
        !eligible(live, hub) ||
        live.id !== tab.id ||
        live.url !== tab.url ||
        (live.title ?? "") !== tab.title ||
        documentId !== tab.documentId
      )
        throw new Error("Changed")
    }
    const check = () => {
      if (
        !current() ||
        this.#handles.get(key) !== handle ||
        handle.expires <= Date.now() ||
        busy(tab.id)
      )
        throw new Error("Expired")
    }
    let attached = false
    try {
      check()
      await verify()
      check()
      await api.attach(tab.id)
      attached = true
      await verify()
      check()
      commit(tab)
      attached = false
    } finally {
      this.invalidate(tab.id)
      if (attached) await api.detach(tab.id).catch(() => undefined)
      this.#reserved.delete(tab.id)
    }
  }
}
