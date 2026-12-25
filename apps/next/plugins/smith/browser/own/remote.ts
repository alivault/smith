// The extension's remote-tabs protocol, one broker per paired socket.
// Only the requesting owner's sign-in can use its tab handles, and only
// while the exact request the owner saw is still live.
import { randomUUID } from "node:crypto"
import type { WebSocket } from "ws"
import type { Ask } from "./hub.ts"
import { clean } from "./pairing.ts"

export type RemoteTab = { id: string; title: string; origin: string }
export type RemoteAction = { extension: string; number: number; at: number } & (
  | { action: "pair"; code: string }
  | { action: "list" }
  | { action: "share"; tabId: string }
)
type Pending = {
  action: RemoteAction["action"]
  ask: Ask
  finish: (tabs: RemoteTab[]) => void
  fail: (message: string) => void
}
export const stale = "This agent no longer waits for that tab request."
function listed(value: unknown): RemoteTab {
  const { id, title, origin } = (value ?? {}) as Record<string, unknown>
  if (
    typeof id === "string" &&
    /^[\w-]{1,256}$/.test(id) &&
    typeof title === "string" &&
    typeof origin === "string" &&
    /^https?:\/\//.test(origin) &&
    new URL(origin).origin === origin
  )
    return { id, title: clean(title, 300), origin }
  throw new Error("Invalid tab")
}
export class RemoteTabs {
  enabled = false
  readonly #pending = new Map<string, Pending>()
  disable() {
    this.enabled = false
    for (const pending of this.#pending.values())
      pending.fail("Chrome disconnected or stopped remote sharing.")
  }
  send(
    socket: WebSocket,
    action: RemoteAction,
    ask: Ask,
    token: string,
    signal?: AbortSignal
  ) {
    if (!this.enabled || socket.readyState !== 1)
      throw new Error("Enable remote tab sharing in Chrome first.")
    if (this.#pending.size >= 32)
      throw new Error("Too many requests. Try again shortly.")
    signal?.throwIfAborted()
    const id = randomUUID()
    const message = {
      type: "remote-tabs",
      id,
      action: action.action,
      token,
      ...(action.action === "pair"
        ? { code: action.code }
        : {
            target: {
              machineId: "local",
              conversationId: ask.number,
              at: ask.at,
            },
          }),
      ...(action.action === "share" ? { tabId: action.tabId } : {}),
    }
    return new Promise<RemoteTab[]>((resolve, reject) => {
      const abort = () => pending.fail("Request cancelled.")
      const timer = setTimeout(
        () => pending.fail("Chrome did not answer. Try again."),
        20000
      )
      timer.unref()
      const clear = () => {
        clearTimeout(timer)
        signal?.removeEventListener("abort", abort)
        return this.#pending.delete(id)
      }
      const pending: Pending = {
        action: action.action,
        ask,
        finish: (tabs) => {
          if (clear()) resolve(tabs)
        },
        fail: (why) => {
          if (clear()) reject(new Error(why))
        },
      }
      this.#pending.set(id, pending)
      signal?.addEventListener("abort", abort, { once: true })
      try {
        socket.send(JSON.stringify(message), (error) => {
          if (error) pending.fail("Chrome disconnected.")
        })
      } catch {
        pending.fail("Chrome disconnected.")
      }
    })
  }
  result(message: Record<string, any>, current: (ask: Ask) => boolean) {
    const pending = this.#pending.get(message.id)
    if (!pending) return
    if (!current(pending.ask)) return pending.fail(stale)
    if (message.error !== undefined)
      return pending.fail(
        pending.action === "pair"
          ? "Chrome refused the code. Generate another one."
          : "Chrome refused the request. Pair this device or refresh the tabs."
      )
    if (pending.action === "pair" && message.tabs === undefined)
      return pending.finish([])
    if (
      pending.action === "list" &&
      Array.isArray(message.tabs) &&
      message.tabs.length <= 5000
    ) {
      try {
        return pending.finish(message.tabs.map(listed))
      } catch {
        pending.fail("Chrome sent an invalid tab list.")
        return
      }
    }
    pending.fail("Unexpected response from Chrome.")
  }
  // The share itself is the reply. Consume its id before binding, in this turn.
  claim(id: unknown, ask: Ask | undefined) {
    const pending = typeof id === "string" ? this.#pending.get(id) : undefined
    if (!pending) return false
    if (pending.action !== "share" || pending.ask !== ask) {
      pending.fail(stale)
      return false
    }
    pending.finish([])
    return true
  }
}
