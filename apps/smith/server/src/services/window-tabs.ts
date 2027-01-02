import { randomUUID } from "node:crypto"

import type { HostEvents } from "../extensions/host.ts"

export const TABS_REQUEST_EVENT = "tabs_request"

export type TabsChange = {
  action: "open" | "close" | "expand" | "restore" | "resize"
  tab?: string
  file?: string
  side?: "left" | "right" | "above" | "below"
  of?: string
  with?: string
  before?: string
  width?: number
  height?: number
}

export type TabsReply = {
  id?: unknown
  contextId?: unknown
  idleMs?: unknown
  text?: unknown
  error?: unknown
}

type Request = {
  offer: (contextId: string, idleMs: number) => void
  answer: (
    contextId: string,
    reply: { text: string } | { error: string }
  ) => void
}

const DEFAULT_WAITS = {
  first: 2_500,
  others: 400,
  answer: 10_000,
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((onValue, onError) => {
    resolve = onValue
    reject = onError
  })
  return { promise, resolve, reject }
}

export class WindowTabs {
  readonly #events: HostEvents
  readonly #pages: (agentId: string) => number
  readonly #waits: typeof DEFAULT_WAITS
  readonly #requests = new Map<string, Request>()

  constructor(options: {
    events: HostEvents
    pages: (agentId: string) => number
    waits?: Partial<typeof DEFAULT_WAITS>
  }) {
    this.#events = options.events
    this.#pages = options.pages
    this.#waits = { ...DEFAULT_WAITS, ...options.waits }
  }

  async run(
    agentId: string,
    changes: readonly TabsChange[],
    signal?: AbortSignal
  ): Promise<string> {
    signal?.throwIfAborted()
    const pages = this.#pages(agentId)
    if (pages === 0)
      throw new Error(
        "The user does not have this conversation open in a Smith window now, so there are no tabs to change."
      )
    const id = randomUUID()
    const offers = new Map<string, number>()
    const offered = deferred<void>()
    const answered = deferred<string>()
    answered.promise.catch(() => {})
    let chosen: string | undefined
    let timer = setTimeout(offered.resolve, this.#waits.first)
    const abort = () => {
      offered.resolve()
      answered.reject(signal?.reason ?? new Error("Aborted"))
    }
    signal?.addEventListener("abort", abort, { once: true })
    this.#requests.set(id, {
      offer: (contextId, idleMs) => {
        if (chosen) return
        offers.set(contextId, idleMs)
        clearTimeout(timer)
        if (offers.size >= pages) offered.resolve()
        else timer = setTimeout(offered.resolve, this.#waits.others)
      },
      answer: (contextId, reply) => {
        if (contextId !== chosen) return
        if ("error" in reply) answered.reject(new Error(reply.error))
        else answered.resolve(reply.text)
      },
    })
    try {
      this.#events.push({ type: TABS_REQUEST_EVENT, id, agentId }, { agentId })
      await offered.promise
      signal?.throwIfAborted()
      chosen = [...offers].sort(([, left], [, right]) => left - right)[0]?.[0]
      if (!chosen)
        throw new Error(
          "The user's Smith window did not answer. It can be in the background, or it has an older version of the page: a reload then helps."
        )
      timer = setTimeout(
        () =>
          answered.reject(
            new Error(
              "The user's Smith window did not answer in time. Call tabs without changes to see what it shows."
            )
          ),
        this.#waits.answer
      )
      this.#events.push(
        { type: TABS_REQUEST_EVENT, id, agentId, changes },
        { agentId, contextId: chosen }
      )
      return await answered.promise
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener("abort", abort)
      this.#requests.delete(id)
    }
  }

  reply(reply: TabsReply) {
    const { contextId, error, id, idleMs, text } = reply
    const request = typeof id === "string" ? this.#requests.get(id) : undefined
    if (!request || typeof contextId !== "string" || !contextId) return false
    if (typeof error === "string") request.answer(contextId, { error })
    else if (typeof text === "string") request.answer(contextId, { text })
    else
      request.offer(
        contextId,
        typeof idleMs === "number" ? idleMs : Number.POSITIVE_INFINITY
      )
    return true
  }
}
