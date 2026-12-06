/**
 * A stand-in for the user's Chrome and the Smith extension, for tests.
 *
 * Chrome runs headless with a temp profile (never the user's). `CdpDebugger`
 * plays `chrome.debugger` and `chrome.tabs` over Chrome's own CDP socket:
 * tabs are page targets, `attach` is `Target.attachToTarget` with flat
 * sessions, and the events of a tab and of its frames and workers come
 * with the tab's ID, as `chrome.debugger.onEvent` gives them. The real
 * extension code (`HubClient`, `TabSession`) runs on top of it.
 */
import { spawn, type ChildProcess } from "node:child_process"
import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { WebSocket } from "ws"

import type { DebuggerApi } from "../../../chrome-extension/src/tab-session.ts"
import { findChrome } from "../src/services/browser.ts"

type Pending = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

export type ChromeEvents = {
  debuggerEvent(
    source: { tabId?: number; sessionId?: string },
    method: string,
    params?: unknown
  ): void
  debuggerDetached(tabId: number, reason: string): void
  tabCreated(tab: { id?: number; openerTabId?: number }): void
  tabRemoved(tabId: number): void
}

export class CdpDebugger implements DebuggerApi {
  readonly badges = new Map<number, boolean>()
  readonly waiting = new Map<number, boolean>()
  readonly #socket: WebSocket
  readonly #pending = new Map<number, Pending>()
  readonly #tabOfTarget = new Map<string, number>()
  readonly #targetOfTab = new Map<number, string>()
  /** The session of each attached tab. */
  readonly #sessionOfTab = new Map<number, string>()
  readonly #tabOfSession = new Map<string, number>()
  /** Sessions of frames and workers: their tab. */
  readonly #childOf = new Map<string, number>()
  #nextId = 1
  #nextTab = 100
  events: ChromeEvents | undefined

  private constructor(socket: WebSocket) {
    this.#socket = socket
    // One message a task, as Chrome gives them to an extension: the
    // promise of a response settles before the next event comes.
    socket.on("message", (data) => {
      const text = String(data)
      setImmediate(() => this.#onMessage(text))
    })
  }

  static async connect(url: string) {
    const socket = new WebSocket(url, { perMessageDeflate: false })
    socket.on("error", () => undefined)
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve())
      socket.once("error", reject)
    })
    const api = new CdpDebugger(socket)
    await api.#send("Target.setDiscoverTargets", { discover: true })
    return api
  }

  #send(method: string, params?: Record<string, unknown>, sessionId?: string) {
    const id = this.#nextId++
    this.#socket.send(
      JSON.stringify({
        id,
        method,
        params: params ?? {},
        ...(sessionId ? { sessionId } : {}),
      })
    )
    return new Promise<unknown>((resolve, reject) =>
      this.#pending.set(id, { resolve, reject })
    )
  }

  #onMessage(text: string) {
    const message = JSON.parse(text) as {
      id?: number
      result?: unknown
      error?: { message: string }
      method?: string
      params?: Record<string, unknown>
      sessionId?: string
    }
    if (message.id !== undefined) {
      const pending = this.#pending.get(message.id)
      this.#pending.delete(message.id)
      if (message.error)
        pending?.reject(new Error(JSON.stringify(message.error)))
      else pending?.resolve(message.result)
      return
    }
    const { method = "", params = {}, sessionId } = message
    if (!sessionId) {
      this.#browserEvent(method, params)
      return
    }
    const tabId = this.#tabOfSession.get(sessionId)
    if (tabId !== undefined) {
      if (method === "Target.attachedToTarget")
        this.#childOf.set(String(params.sessionId), tabId)
      this.events?.debuggerEvent({ tabId }, method, params)
      return
    }
    const parent = this.#childOf.get(sessionId)
    if (parent !== undefined)
      this.events?.debuggerEvent({ tabId: parent, sessionId }, method, params)
  }

  #browserEvent(method: string, params: Record<string, unknown>) {
    const info = params.targetInfo as
      | { targetId: string; type: string; openerId?: string }
      | undefined
    if (method === "Target.targetCreated" && info?.type === "page") {
      if (this.#tabOfTarget.has(info.targetId)) return
      const tabId = this.#tab(info.targetId)
      const opener = info.openerId
        ? this.#tabOfTarget.get(info.openerId)
        : undefined
      this.events?.tabCreated({
        id: tabId,
        ...(opener !== undefined ? { openerTabId: opener } : {}),
      })
    } else if (method === "Target.targetDestroyed") {
      const tabId = this.#tabOfTarget.get(String(params.targetId))
      if (tabId !== undefined) this.events?.tabRemoved(tabId)
    } else if (method === "Target.detachedFromTarget") {
      const tabId = this.#tabOfSession.get(String(params.sessionId))
      if (tabId === undefined) return
      this.#tabOfSession.delete(String(params.sessionId))
      this.#sessionOfTab.delete(tabId)
    }
  }

  #tab(targetId: string) {
    const known = this.#tabOfTarget.get(targetId)
    if (known !== undefined) return known
    const tabId = this.#nextTab++
    this.#tabOfTarget.set(targetId, tabId)
    this.#targetOfTab.set(tabId, targetId)
    return tabId
  }

  /** The page tabs now, as `chrome.tabs.query` gives them. */
  async pages() {
    const { targetInfos } = (await this.#send("Target.getTargets")) as {
      targetInfos: Array<{
        targetId: string
        type: string
        url: string
        title: string
      }>
    }
    return targetInfos
      .filter((info) => info.type === "page")
      .map((info) => ({
        id: this.#tab(info.targetId),
        url: info.url,
        title: info.title,
      }))
  }

  /** Run a command in a tab, as the user's own page does. */
  async evaluate(tabId: number, expression: string) {
    const { sessionId } = (await this.#send("Target.attachToTarget", {
      targetId: this.#targetOfTab.get(tabId),
      flatten: true,
    })) as { sessionId: string }
    try {
      const { result } = (await this.#send(
        "Runtime.evaluate",
        { expression, returnByValue: true, awaitPromise: true },
        sessionId
      )) as { result: { value: unknown } }
      return result.value
    } finally {
      await this.#send("Target.detachFromTarget", { sessionId }).catch(
        () => undefined
      )
    }
  }

  async attach(tabId: number) {
    if (this.#sessionOfTab.has(tabId))
      throw new Error("Another debugger is already attached to the tab")
    const { sessionId } = (await this.#send("Target.attachToTarget", {
      targetId: this.#targetOfTab.get(tabId),
      flatten: true,
    })) as { sessionId: string }
    this.#sessionOfTab.set(tabId, sessionId)
    this.#tabOfSession.set(sessionId, tabId)
  }

  async detach(tabId: number) {
    const sessionId = this.#sessionOfTab.get(tabId)
    if (!sessionId) return
    this.#sessionOfTab.delete(tabId)
    this.#tabOfSession.delete(sessionId)
    await this.#send("Target.detachFromTarget", { sessionId })
  }

  /** Detach as the user does with Chrome's debugging bar. */
  async userDetach(tabId: number) {
    await this.detach(tabId)
    this.events?.debuggerDetached(tabId, "canceled_by_user")
  }

  sendCommand(
    target: { tabId: number; sessionId?: string },
    method: string,
    params?: Record<string, unknown>
  ) {
    const sessionId = target.sessionId ?? this.#sessionOfTab.get(target.tabId)
    if (!sessionId) return Promise.reject(new Error("Debugger is not attached"))
    return this.#send(method, params, sessionId)
  }

  async createTab(options: { url?: string; openerTabId: number }) {
    const { targetId } = (await this.#send("Target.createTarget", {
      url: options.url ?? "about:blank",
    })) as { targetId: string }
    return { id: this.#tab(targetId) }
  }

  async removeTab(tabId: number) {
    await this.#send("Target.closeTarget", {
      targetId: this.#targetOfTab.get(tabId),
    })
  }

  badge(tabId: number, shared: boolean) {
    this.badges.set(tabId, shared)
  }

  waitingBadge(tabId: number, on: boolean) {
    this.waiting.set(tabId, on)
  }

  close() {
    this.#socket.close()
  }
}

/** Headless Chrome with a temp profile, and its CDP socket URL. */
export async function launchChrome() {
  const executable = findChrome()
  if (!executable) throw new Error("No Chrome")
  const profile = await mkdtemp(join(tmpdir(), "smith-user-chrome-"))
  const chrome: ChildProcess = spawn(
    executable,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "about:blank",
    ],
    { stdio: ["ignore", "ignore", "pipe"] }
  )
  const url = await new Promise<string>((resolve, reject) => {
    let text = ""
    chrome.stderr!.setEncoding("utf8")
    chrome.stderr!.on("data", (chunk: string) => {
      text += chunk
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(text)
      if (match) resolve(match[1]!)
    })
    chrome.once("exit", () => reject(new Error(`Chrome exited: ${text}`)))
  })
  return {
    url,
    profile,
    async close() {
      const exited = new Promise((resolve) => chrome.once("exit", resolve))
      chrome.kill()
      await exited
    },
  }
}

/** Keep the extension's config in memory. */
export function memoryStore() {
  let config = {}
  return {
    async get() {
      return { ...config }
    },
    async set(next: object) {
      config = { ...next }
    },
  }
}
