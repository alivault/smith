import type { CDPSession, Page } from "playwright-core"

import type { BrowserHandoff, BrowserManager, BrowserTab } from "./browser.ts"
import type { UserTabs } from "./user-tab.ts"

export type BrowserViewEvent =
  | {
      type: "state"
      open: boolean
      tabs: BrowserTab[]
      active?: string
      handoff?: BrowserHandoff
      fileChooser?: { multiple: boolean }
      userTab?: { title: string; url: string }
    }
  | {
      type: "frame"
      data: string
      width: number
      height: number
    }
  | { type: "error"; error: string }

export type BrowserViewInput =
  | {
      type: "mouse"
      action: "move" | "down" | "up"
      x: number
      y: number
      button?: "left" | "right" | "middle"
      clickCount?: number
    }
  | { type: "wheel"; x: number; y: number; dx: number; dy: number }
  | { type: "key"; key: string }
  | { type: "text"; text: string }
  | { type: "navigate"; url: string }
  | { type: "back" }
  | { type: "forward" }
  | { type: "reload" }
  | { type: "switch_tab"; id: string }
  | { type: "close_tab"; id: string }
  | { type: "start" }
  | {
      type: "files"
      files: Array<{ name: string; mimeType: string; data: string }>
      x?: number
      y?: number
    }
  | { type: "cancel_files" }
  | { type: "stop_user_tab" }

const NAVIGATION_TIMEOUT_MS = 30_000
const ATTACH_RETRY_MS = 300
const MAX_ATTACH_RETRIES = 10
const PERSIST_DELAY_MS = 2000

export class BrowserView {
  readonly #browser: BrowserManager
  readonly #userTabs: UserTabs | undefined
  readonly #conversationId: number
  readonly #savedTabs: () => Promise<BrowserTab[]>
  readonly #send: (event: BrowserViewEvent, done?: () => void) => void
  #stopWatch: (() => void) | undefined
  #stopUserTabWatch: (() => void) | undefined
  #page: Page | undefined
  #cdp: CDPSession | undefined
  #stopped = false
  #attachFailures = 0
  #persistTimer: ReturnType<typeof setTimeout> | undefined
  #updating: Promise<void> = Promise.resolve()

  constructor(options: {
    browser: BrowserManager
    userTabs?: UserTabs
    conversationId: number
    savedTabs: () => Promise<BrowserTab[]>
    send: (event: BrowserViewEvent, done?: () => void) => void
  }) {
    this.#browser = options.browser
    this.#userTabs = options.userTabs
    this.#conversationId = options.conversationId
    this.#savedTabs = options.savedTabs
    this.#send = options.send
  }

  start() {
    this.#stopWatch = this.#browser.watch(this.#conversationId, () =>
      this.#update()
    )
    this.#stopUserTabWatch = this.#userTabs?.watch(this.#conversationId, () =>
      this.#update()
    )
    this.#update()
  }

  stop() {
    this.#stopped = true
    this.#stopWatch?.()
    this.#stopUserTabWatch?.()
    if (this.#persistTimer) {
      clearTimeout(this.#persistTimer)
      void this.#browser.persist(this.#conversationId).catch(() => undefined)
    }
    void this.#detach()
  }

  #update() {
    this.#updating = this.#updating
      .then(() => this.#refresh())
      .catch((error: unknown) => this.#error(error))
  }

  async #refresh() {
    if (this.#stopped) return
    const conversation = this.#conversationId
    const open = this.#browser.isOpen(conversation)
    const active = open
      ? await this.#browser.activePage(conversation)
      : undefined
    const { tabs, active: activeId } = open
      ? await this.#browser.tabs(conversation)
      : { tabs: await this.#savedTabs().catch(() => []), active: undefined }
    const handoff = this.#browser.handoff(conversation)
    const fileChooser = open
      ? await this.#browser.fileChooser(conversation)
      : undefined
    const userTab = this.#userTabs?.attachment(conversation)?.tab
    this.#send({
      type: "state",
      open,
      tabs,
      ...(activeId ? { active: activeId } : {}),
      ...(handoff ? { handoff } : {}),
      ...(fileChooser ? { fileChooser } : {}),
      ...(userTab ? { userTab } : {}),
    })
    if (active?.page !== this.#page) {
      await this.#detach()
      if (active) await this.#attachOrRetry(active.page)
    }
  }

  async #attachOrRetry(page: Page) {
    try {
      await this.#attach(page)
      this.#attachFailures = 0
    } catch (error) {
      await this.#detach()
      if (this.#stopped || page.isClosed()) return
      if (++this.#attachFailures > MAX_ATTACH_RETRIES) {
        this.#attachFailures = 0
        this.#error(error)
        return
      }
      setTimeout(() => this.#update(), ATTACH_RETRY_MS)
    }
  }

  async #attach(page: Page) {
    if (this.#stopped) return
    this.#page = page
    const cdp = await page.context().newCDPSession(page)
    this.#cdp = cdp
    cdp.on("Page.screencastFrame", (frame) => {
      const ack = () => {
        void cdp
          .send("Page.screencastFrameAck", { sessionId: frame.sessionId })
          .catch(() => undefined)
      }
      if (this.#cdp !== cdp) return
      this.#send(
        {
          type: "frame",
          data: frame.data,
          width: frame.metadata.deviceWidth,
          height: frame.metadata.deviceHeight,
        },
        ack
      )
    })
    const viewport = page.viewportSize()
    await cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 70,
      everyNthFrame: 1,
      ...(viewport
        ? { maxWidth: viewport.width, maxHeight: viewport.height }
        : {}),
    })
    const image = await page
      .screenshot({ type: "jpeg", quality: 70, scale: "css" })
      .catch(() => undefined)
    if (image && viewport && this.#cdp === cdp)
      this.#send({
        type: "frame",
        data: image.toString("base64"),
        width: viewport.width,
        height: viewport.height,
      })
  }

  async #detach() {
    const cdp = this.#cdp
    this.#cdp = undefined
    this.#page = undefined
    if (!cdp) return
    await cdp.send("Page.stopScreencast").catch(() => undefined)
    await cdp.detach().catch(() => undefined)
  }

  #error(error: unknown) {
    this.#send({
      type: "error",
      error: error instanceof Error ? error.message : String(error),
    })
  }

  #persistSoon() {
    if (this.#persistTimer) clearTimeout(this.#persistTimer)
    this.#persistTimer = setTimeout(() => {
      this.#persistTimer = undefined
      void this.#browser.persist(this.#conversationId).catch(() => undefined)
    }, PERSIST_DELAY_MS)
  }

  async input(message: BrowserViewInput) {
    const conversation = this.#conversationId
    this.#browser.touch(conversation)
    try {
      if (message.type === "stop_user_tab") {
        this.#userTabs?.stop(conversation, "The user clicked Stop in Smith")
        return
      }
      if (message.type === "start") {
        await this.#browser.session(conversation, await this.#savedTabs())
        return
      }
      if (message.type === "navigate") {
        const text = message.url.trim()
        if (!text) return
        const url = /^\w+:\/\//.test(text) ? text : `https://${text}`
        const tabs = this.#browser.isOpen(conversation)
          ? []
          : await this.#savedTabs()
        await this.#browser.open(conversation, tabs, url, false)
        this.#persistSoon()
        return
      }
      if (message.type === "cancel_files") {
        await this.#browser.answerFileChooser(conversation, [])
        return
      }
      if (message.type === "files") {
        const files = message.files.map((file) => ({
          name: file.name,
          mimeType: file.mimeType || "application/octet-stream",
          buffer: Buffer.from(file.data, "base64"),
        }))
        const point =
          message.x !== undefined && message.y !== undefined
            ? { x: message.x, y: message.y }
            : undefined
        if (!point) {
          await this.#browser.answerFileChooser(conversation, files)
        } else if (this.#page && !this.#page.isClosed()) {
          await dropFiles(this.#page, point, message.files)
        }
        this.#persistSoon()
        return
      }
      if (message.type === "switch_tab") {
        await this.#browser.switchTab(conversation, message.id)
        return
      }
      if (message.type === "close_tab") {
        await this.#browser.closeTab(conversation, message.id)
        return
      }
      const page = this.#page
      if (!page || page.isClosed()) return
      switch (message.type) {
        case "mouse": {
          await page.mouse.move(message.x, message.y)
          const options = {
            button: message.button ?? "left",
            clickCount: message.clickCount ?? 1,
          } as const
          if (message.action === "down") await page.mouse.down(options)
          if (message.action === "up") {
            await page.mouse.up(options)
            this.#persistSoon()
          }
          break
        }
        case "wheel":
          await page.mouse.move(message.x, message.y)
          await page.mouse.wheel(message.dx, message.dy)
          break
        case "key":
          await page.keyboard.press(message.key)
          this.#persistSoon()
          break
        case "text":
          await page.keyboard.insertText(message.text)
          this.#persistSoon()
          break
        case "back":
          await page.goBack({ timeout: NAVIGATION_TIMEOUT_MS })
          break
        case "forward":
          await page.goForward({ timeout: NAVIGATION_TIMEOUT_MS })
          break
        case "reload":
          await page.reload({ timeout: NAVIGATION_TIMEOUT_MS })
          break
      }
    } catch (error) {
      this.#error(error)
    }
  }
}

async function dropFiles(
  page: Page,
  point: { x: number; y: number },
  files: Array<{ name: string; mimeType: string; data: string }>
) {
  await page.evaluate(
    `(${DROP_SCRIPT})(${JSON.stringify({ ...point, files })})`
  )
}

const DROP_SCRIPT = `({ x, y, files }) => {
  const target = document.elementFromPoint(x, y)
  if (!target) return
  const transfer = new DataTransfer()
  for (const file of files) {
    const bytes = Uint8Array.from(atob(file.data), (char) => char.charCodeAt(0))
    transfer.items.add(new File([bytes], file.name, { type: file.mimeType }))
  }
  if (target instanceof HTMLInputElement && target.type === "file") {
    target.files = transfer.files
    target.dispatchEvent(new Event("input", { bubbles: true }))
    target.dispatchEvent(new Event("change", { bubbles: true }))
    return
  }
  for (const type of ["dragenter", "dragover", "drop"]) {
    target.dispatchEvent(new DragEvent(type, {
      bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: transfer,
    }))
  }
}`
