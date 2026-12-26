import type { Event, Live } from "./view/contract.ts"
import { randomUUID } from "node:crypto"
import { fork, type ChildProcess } from "node:child_process"
import { isAbsolute } from "node:path"
import type { SessionId } from "@earendil-works/pi-roam/v1"
import { childEntry } from "./entry.ts"

type Reply = { text: string; image?: string; error?: boolean }
type Picture = {
  seq: number
  data: string
  width: number
  height: number
  across: number
  down: number
}
type Instance = {
  state: Live
  picture?: Picture
  /** A tab of a person's own Chrome, instead of a browser of its own. */
  shared?: boolean
  child: ChildProcess
  busy: boolean
  timer?: ReturnType<typeof setTimeout>
}
type Message = Reply & {
  copied?: string
  live?: {
    state?: Live
    frame?: Omit<Picture, "seq">
    failed?: string
  }
}
/** Somebody who looks at a conversation's browser, or its place. */
type Viewers = {
  version: number
  waiting: Set<() => void>
  count: number
  problem?: string | undefined
  leave?: ReturnType<typeof setTimeout>
}
const idle = 600000
const empty: Live = { open: false, tabs: [], loading: false }
export class BrowserPool {
  private readonly instances = new Map<string, Instance>()
  private readonly viewers = new Map<string, Viewers>()
  // Never one that a pane saw from an earlier pool.
  private last = Date.now()
  /** The file with cookies the owner gave agents. It may not exist. */
  cookies = ""
  /** Whose agents these are. */
  session: SessionId | undefined
  close(id: string) {
    const current = this.instances.get(id)
    if (!current) return
    this.instances.delete(id)
    clearTimeout(current.timer)
    if (current.child.connected) current.child.disconnect()
    const kill = setTimeout(() => current.child.kill(), 3000)
    kill.unref()
    this.changed(id)
  }
  shutdown() {
    for (const id of this.instances.keys()) this.close(id)
  }
  private viewersOf(id: string) {
    let found = this.viewers.get(id)
    if (!found) {
      found = { version: ++this.last, waiting: new Set(), count: 0 }
      this.viewers.set(id, found)
    }
    return found
  }
  private changed(id: string, state = true) {
    const viewers = this.viewersOf(id)
    if (state) viewers.version = ++this.last
    for (const wake of viewers.waiting) wake()
  }
  /** Closes the browser when nobody used or watched it for a while. */
  private rest(id: string, row: Instance) {
    clearTimeout(row.timer)
    row.timer = setTimeout(() => {
      if (this.instances.get(id) !== row) return
      if (row.busy || this.viewers.get(id)?.count) this.rest(id, row)
      else this.close(id)
    }, idle)
    row.timer.unref()
  }
  private watch(id: string, on: boolean) {
    const row = this.instances.get(id)
    if (row?.child.connected) row.child.send({ watch: on })
  }
  /**
   * Answers when there is something else than the pane has seen. One call at a
   * time, so a slow network gets fewer pictures, not a queue of old ones.
   */
  async next(
    id: string,
    seen: { version?: number | undefined; picture?: number | undefined },
    signal?: AbortSignal
  ) {
    const viewers = this.viewersOf(id)
    clearTimeout(viewers.leave)
    if (!viewers.count++ && !viewers.leave) this.watch(id, true)
    delete viewers.leave
    try {
      const news = () =>
        viewers.version !== seen.version ||
        (this.instances.get(id)?.picture?.seq ?? seen.picture) !== seen.picture
      if (!news())
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timeout)
            viewers.waiting.delete(done)
            signal?.removeEventListener("abort", done)
            resolve()
          }
          const timeout = setTimeout(done, 20000)
          viewers.waiting.add(done)
          signal?.addEventListener("abort", done, { once: true })
        })
      signal?.throwIfAborted()
      const row = this.instances.get(id)
      const { problem } = viewers
      return {
        version: viewers.version,
        state: row?.state ?? { ...empty, ...(problem ? { problem } : {}) },
        ...(row?.picture && row.picture.seq !== seen.picture
          ? { picture: row.picture }
          : {}),
      }
    } finally {
      // The next call follows at once if they still look.
      if (!--viewers.count) {
        clearTimeout(viewers.leave)
        viewers.leave = setTimeout(() => {
          delete viewers.leave
          this.watch(id, false)
          if (!this.instances.has(id)) this.viewers.delete(id)
        }, 3000)
        viewers.leave.unref()
      }
    }
  }
  /** Does what a person did in the pane. An address opens a browser. */
  act(id: string, events: readonly Event[]) {
    let row = this.instances.get(id)
    if (events.some(({ type }) => type === "end")) return this.close(id)
    if (!row) {
      if (!events.some(({ type }) => type === "navigate")) return
      this.viewersOf(id).problem = undefined
      try {
        row = this.start(id)
      } catch (error) {
        this.viewersOf(id).problem = (error as Error).message
        return this.changed(id)
      }
      row.state = { ...empty, open: true, loading: true }
      this.changed(id)
    }
    if (row.shared) return
    row.child.send({ act: events })
    this.rest(id, row)
  }
  async copy(id: string, cut: boolean) {
    const child = this.instances.get(id)?.child
    if (!child?.connected) return ""
    const copy = randomUUID()
    return new Promise<string>((resolve) => {
      const finish = (text = "") => {
        clearTimeout(timeout)
        child.off("message", done)
        resolve(text)
      }
      const done = (reply: Message) => {
        if (reply.copied === copy) finish(reply.text)
      }
      const timeout = setTimeout(finish, 3000)
      child.on("message", done)
      child.send({ copy, cut })
    })
  }
  async perform(
    id: string,
    input: { action: string },
    signal?: AbortSignal
  ): Promise<Reply> {
    signal?.throwIfAborted()
    if (input.action === "close") {
      this.close(id)
      return { text: "Closed this browser and discarded its site data." }
    }
    let current = this.instances.get(id)
    if (!current) {
      if (
        input.action !== "open" ||
        !isAbsolute(childEntry) ||
        this.instances.size >= 3
      )
        throw new Error(
          "Open a page first (up to three active conversations per worker)."
        )
      current = this.start(id)
    } else if (current.shared && !current.child.connected)
      throw new Error("The shared tab was given back.")
    return this.dispatch(id, current, { agent: input }, signal)
  }
  /** Takes over the tab at `address`, instead of the browser there was. */
  async share(id: string, address: string, signal?: AbortSignal) {
    signal?.throwIfAborted()
    this.close(id)
    const row = this.start(id)
    row.shared = true
    const reply = await this.dispatch(id, row, { tab: address }, signal)
    if (reply.error) this.close(id)
    return reply
  }
  private start(id: string) {
    if (!isAbsolute(childEntry) || this.instances.size >= 3)
      throw new Error("Up to three conversations can have a browser at once.")
    const { HOME, PATH, TMPDIR, CHROMIUM_BIN, LANG, DISPLAY } = process.env
    const child = fork(childEntry, [], {
      silent: true,
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      env: {
        HOME,
        PATH,
        TMPDIR,
        CHROMIUM_BIN,
        LANG,
        DISPLAY,
        SMITH_BROWSER_COOKIES: this.cookies,
      },
      execArgv: [],
    })
    const row: Instance = {
      child,
      busy: false,
      state: empty,
    }
    this.instances.set(id, row)
    if (this.viewers.get(id)?.count) child.send({ watch: true })
    this.rest(id, row)
    child.on("message", ({ live }: Message) => {
      if (!live || this.instances.get(id) !== row) return
      if (live.failed) {
        this.viewersOf(id).problem = live.failed
        return this.close(id)
      }
      if (live.state) row.state = live.state
      if (live.frame) row.picture = { ...live.frame, seq: ++this.last }
      this.changed(id, !!live.state)
    })
    const ended = () => {
      if (this.instances.get(id)?.child === child) this.close(id)
    }
    child.on("exit", ended)
    child.on("error", ended)
    return row
  }
  private dispatch(
    id: string,
    row: Instance,
    input: object,
    signal?: AbortSignal
  ) {
    if (row.busy) throw new Error("Wait for the previous action.")
    row.busy = true
    return new Promise<Reply>((resolve, reject) => {
      const finish = () => {
        clearTimeout(timeout)
        signal?.removeEventListener("abort", failed)
        row.child.off("message", done)
        row.child.off("error", failed)
        row.child.off("exit", failed)
        row.child.off("disconnect", failed)
        row.busy = false
      }
      const failed = () => {
        finish()
        if (this.instances.get(id) === row) this.close(id)
        reject(new Error("Browser disconnected. The last action may have run."))
      }
      const done = (reply: Message) => {
        if (reply.live || reply.copied) return
        finish()
        this.rest(id, row)
        resolve(reply)
      }
      const timeout = setTimeout(failed, 35000)
      row.child.on("message", done)
      row.child.once("error", failed)
      row.child.once("exit", failed)
      row.child.once("disconnect", failed)
      signal?.addEventListener("abort", failed, { once: true })
      try {
        row.child.send(input)
      } catch {
        failed()
      }
    })
  }
}
