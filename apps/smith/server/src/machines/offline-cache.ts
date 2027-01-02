import {
  applyListUpdate,
  type ListUpdate,
} from "../../../src/lib/smith/list-changes.ts"

type Payload = Record<string, unknown> & { type?: unknown }

const MAX_RESPONSES = 300
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const MAX_TOTAL_BYTES = 24 * 1024 * 1024
const MAX_CONTEXTS = 20
const MAX_AGENTS_PER_CONTEXT = 6

export function cacheableGet(path: string) {
  return (
    path.startsWith("/api/") &&
    !path.startsWith("/api/terminal/") &&
    !path.startsWith("/api/machine/") &&
    path !== "/api/system/health" &&
    path !== "/api/system/resources"
  )
}

export const MAX_CACHED_RESPONSE_BYTES = MAX_RESPONSE_BYTES

export function applyStatePatch(
  state: Payload,
  payload: Payload
): Payload | undefined {
  const patch = payload.itemsPatch as
    | {
        previousLength?: unknown
        start?: unknown
        deleteCount?: unknown
        items?: unknown
      }
    | undefined
  const items = Array.isArray(state.items) ? (state.items as unknown[]) : []
  if (
    !patch ||
    patch.previousLength !== items.length ||
    typeof patch.start !== "number" ||
    typeof patch.deleteCount !== "number" ||
    !Array.isArray(patch.items) ||
    patch.start < 0 ||
    patch.start + patch.deleteCount > items.length
  )
    return undefined
  const { itemsPatch: _patch, ...rest } = payload
  return {
    ...state,
    ...rest,
    items: [
      ...items.slice(0, patch.start),
      ...(patch.items as unknown[]),
      ...items.slice(patch.start + patch.deleteCount),
    ],
  }
}

type ListsResponse = {
  lists?: Record<string, ListUpdate<{ id?: string }>>
}

function responseKey(key: string) {
  return key.replace(/([?&]since=)[^&]*/g, "$1")
}

function withFullLists(body: Buffer, previous: Buffer | undefined) {
  try {
    const response = JSON.parse(body.toString()) as ListsResponse
    if (!response.lists) return body
    const known = previous
      ? ((JSON.parse(previous.toString()) as ListsResponse).lists ?? {})
      : {}
    const lists: NonNullable<ListsResponse["lists"]> = {}
    for (const [name, update] of Object.entries(response.lists)) {
      if ("agents" in update) {
        lists[name] = update
        continue
      }
      const list = known[name]
      if (!list || !("agents" in list)) return undefined
      const { changed: _changed, removed: _removed, ...head } = update
      lists[name] = {
        ...head,
        ...applyListUpdate(
          { cursor: list.cursor ?? "", agents: list.agents },
          update
        ),
      }
    }
    return Buffer.from(JSON.stringify({ ...response, lists }))
  } catch {
    return undefined
  }
}

export class OfflineCache {
  readonly #responses = new Map<string, { type: string; body: Buffer }>()
  #bytes = 0
  readonly #states = new Map<string, Map<string, Payload>>()
  readonly #agents = new Map<string, Payload>()

  putResponse(address: string, type: string, received: Buffer) {
    const key = responseKey(address)
    const body = /[?&]since=/.test(address)
      ? withFullLists(received, this.#responses.get(key)?.body)
      : received
    this.#deleteResponse(key)
    if (!body || body.length > MAX_RESPONSE_BYTES) return
    this.#responses.set(key, { type, body })
    this.#bytes += body.length
    for (const [oldest] of this.#responses) {
      if (
        this.#responses.size <= MAX_RESPONSES &&
        this.#bytes <= MAX_TOTAL_BYTES
      )
        break
      this.#deleteResponse(oldest)
    }
  }

  #deleteResponse(key: string) {
    const entry = this.#responses.get(key)
    if (!entry) return
    this.#bytes -= entry.body.length
    this.#responses.delete(key)
  }

  response(address: string) {
    const key = responseKey(address)
    const entry = this.#responses.get(key)
    if (!entry) return undefined
    this.#responses.delete(key)
    this.#responses.set(key, entry)
    return entry
  }

  #touch<T>(map: Map<string, T>, key: string, value: T, max: number) {
    map.delete(key)
    map.set(key, value)
    while (map.size > max) map.delete(map.keys().next().value!)
  }

  observeStream(contextId: string) {
    let current: Payload | undefined
    return (payload: Payload) => {
      if (payload.type === "agents") {
        const previous = this.#agents.get(contextId)
        this.#touch(
          this.#agents,
          contextId,
          { ...previous, ...payload },
          MAX_CONTEXTS
        )
        return
      }
      if (payload.type !== "state_sync") return
      if (Array.isArray(payload.items)) current = payload
      else if (payload.itemsPatch !== undefined)
        current = current ? applyStatePatch(current, payload) : undefined
      else if (current) current = { ...current, ...payload }
      if (!current) return
      const key =
        typeof current.agentId === "string" && current.agentId
          ? current.agentId
          : "draft"
      const agents = this.#states.get(contextId) ?? new Map()
      this.#touch(agents, key, current, MAX_AGENTS_PER_CONTEXT)
      this.#touch(this.#states, contextId, agents, MAX_CONTEXTS)
    }
  }

  bootstrap(contextId: string, agentId: string | undefined) {
    const agents = this.#states.get(contextId)
    const state =
      (agentId ? agents?.get(agentId) : undefined) ??
      (agents ? [...agents.values()].at(-1) : undefined)
    const list = this.#agents.get(contextId)
    return [state, list].filter((entry): entry is Payload => Boolean(entry))
  }
}
