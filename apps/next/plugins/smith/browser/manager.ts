import type { Control } from "./view/contract.ts"
import { randomUUID } from "node:crypto"
import { fork, type ChildProcess } from "node:child_process"
import { isAbsolute } from "node:path"
import type { SessionId } from "@earendil-works/pi-roam/v1"
import { childEntry } from "./entry.ts"

type Reply = { text: string; image?: string; error?: boolean }
type Instance = {
  generation: string
  viewing?: boolean
  lease?: { owner: string; id: string; expires: number }
  frames: Set<string>
  /** A tab of a person's own Chrome, instead of a browser of its own. */
  shared?: boolean
  child: ChildProcess
  busy: boolean
  timer?: ReturnType<typeof setTimeout>
}
export class BrowserPool {
  private readonly instances = new Map<string, Instance>()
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
  }
  shutdown() {
    for (const id of this.instances.keys()) this.close(id)
  }
  // Independent, tagged IPC so a late frame can never satisfy an agent call.
  // Viewing cannot create or prolong a browser or cancel a running action.
  async view(id: string, signal?: AbortSignal) {
    const row = this.instances.get(id)
    if (!row || signal?.aborted) return
    const { generation, child } = row
    if (row.busy || row.viewing) return { generation }
    row.viewing = true
    const frame = randomUUID()
    try {
      const image = await new Promise<string | undefined>((resolve) => {
        const done = (reply: { frame?: string; image?: string }) => {
          if (reply.frame === frame) finish(reply.image)
        }
        const cancel = () => finish()
        const finish = (image?: string) => {
          clearTimeout(timeout)
          child.off("message", done)
          child.off("disconnect", cancel)
          signal?.removeEventListener("abort", cancel)
          resolve(image)
        }
        const timeout = setTimeout(cancel, 3000)
        child.on("message", done)
        child.once("disconnect", cancel)
        signal?.addEventListener("abort", cancel, { once: true })
        try {
          child.send({ frame })
        } catch {
          cancel()
        }
      })
      if (!signal?.aborted && this.instances.get(id) === row)
        if (image) {
          if (row.frames.size >= 4)
            row.frames.delete(row.frames.values().next().value!)
          row.frames.add(frame)
          return { generation, image, frame }
        } else return { generation }
    } finally {
      row.viewing = false
    }
  }
  // The two-minute lease is never renewed by polling or implicitly released.
  // On loss of the UI, discard the browser rather than returning it to a model.
  async control(
    id: string,
    input: Control,
    signIn: string,
    signal?: AbortSignal
  ) {
    signal?.throwIfAborted()
    const row = this.instances.get(id)
    const refuse = () =>
      new Error("Browser control unavailable or view changed")
    if (
      !row ||
      !signIn ||
      !input.lease ||
      row.generation !== input.generation ||
      row.busy
    )
      throw refuse()
    const lease = row.lease
    if (input.action === "take") {
      if (lease) throw refuse()
    } else if (
      !lease ||
      lease.owner !== signIn ||
      lease.id !== input.lease ||
      lease.expires <= performance.now()
    )
      throw refuse()
    if (input.action === "discard") {
      this.close(id)
      return
    }
    if (input.action === "release") {
      row.lease = undefined
      row.frames.clear()
      clearTimeout(row.timer)
      row.timer = setTimeout(() => this.close(id), 600000)
      row.timer.unref()
      return
    }
    if (row.viewing || !input.frame || !row.frames.has(input.frame))
      throw refuse()
    if (input.action === "take") {
      row.lease = {
        owner: signIn,
        id: input.lease,
        expires: performance.now() + 120000,
      }
      clearTimeout(row.timer)
      row.timer = setTimeout(() => this.close(id), 120000)
      row.timer.unref()
    }
    const { action, x, y, frame } = input
    const result = await this.dispatch(
      id,
      row,
      { manual: { action, x, y, frame } },
      signal
    )
    if (result.error || this.instances.get(id) !== row) {
      if (action === "take" && this.instances.get(id) === row) this.close(id)
      throw refuse()
    }
  }
  async perform(
    id: string,
    input: { action: string },
    signal?: AbortSignal
  ): Promise<Reply> {
    signal?.throwIfAborted()
    if (this.instances.get(id)?.lease)
      throw new Error(
        "A person has browser control. Wait until they release it."
      )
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
    if (this.instances.get(id)?.lease)
      throw new Error(
        "A person has browser control. Wait until they release it."
      )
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
      generation: randomUUID(),
      frames: new Set(),
    }
    this.instances.set(id, row)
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
    row.frames.clear()
    if (row.busy) throw new Error("Wait for the previous action.")
    if (!row.lease) clearTimeout(row.timer)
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
      const done = (reply: Reply & { frame?: string }) => {
        if (reply.frame) return
        finish()
        if (!row.lease) {
          row.timer = setTimeout(() => this.close(id), 600000)
          row.timer.unref()
        }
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
