import { existsSync, readFileSync, statSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, delimiter, join } from "node:path"

import type {
  Browser,
  BrowserContext,
  Download,
  FileChooser,
  Page,
} from "playwright-core"

import {
  cookieKey,
  mergeCookies,
  readImportedCookies,
  removeImportedCookieFile,
  withoutImported,
  writeImportedCookies,
  type ImportedCookie,
  type ImportedCookieStore,
  type ImportSource,
} from "./browser-cookie-import.ts"

const CHROME_PATHS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/snap/bin/chromium",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
]

const CHROME_COMMANDS = [
  "google-chrome",
  "google-chrome-stable",
  "chromium",
  "chromium-browser",
  "brave",
  "microsoft-edge",
]

function isFile(path: string) {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false
}

export function findChrome() {
  const explicit = process.env.SMITH_BROWSER_PATH?.trim()
  if (explicit) return explicit
  const found = CHROME_PATHS.find(isFile)
  if (found) return found
  const dirs = (process.env.PATH ?? "").split(delimiter).filter(Boolean)
  for (const command of CHROME_COMMANDS) {
    for (const dir of dirs) {
      const path = join(dir, command)
      if (isFile(path)) return path
    }
  }
  return undefined
}

const IDLE_MS = 10 * 60 * 1000
const HEADED_IDLE_MS = 60 * 60 * 1000

export type BrowserTab = {
  id: string
  url: string
  title: string
  favicon?: string
}

const FAVICON_MAX_CHARS = 48_000

const FAVICON_SCRIPT = `async (maxChars) => {
  const links = [...document.querySelectorAll("link[rel~='icon']")]
  const href =
    links.find((link) => link.href.endsWith(".svg"))?.href ||
    links[0]?.href ||
    new URL("/favicon.ico", location.href).href
  if (href.startsWith("data:")) return href.length <= maxChars ? href : ""
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 1500)
  try {
    const response = await fetch(href, { signal: controller.signal })
    if (!response.ok) return ""
    const blob = await response.blob()
    if (!blob.type.startsWith("image/") || blob.size > maxChars * 0.7) return ""
    return await new Promise((done) => {
      const reader = new FileReader()
      reader.onload = () => done(String(reader.result ?? ""))
      reader.onerror = () => done("")
      reader.readAsDataURL(blob)
    })
  } catch {
    return ""
  } finally {
    clearTimeout(timer)
  }
}`

const pageFavicons = new WeakMap<Page, { url: string; icon: string }>()

async function pageFavicon(page: Page): Promise<string> {
  const url = page.url()
  if (!/^https?:/.test(url)) return ""
  const cached = pageFavicons.get(page)
  if (cached?.url === url) return cached.icon
  const icon = await page
    .evaluate<string>(`(${FAVICON_SCRIPT})(${FAVICON_MAX_CHARS})`)
    .catch(() => "")
  const kept = icon.length <= FAVICON_MAX_CHARS ? icon : ""
  pageFavicons.set(page, { url, icon: kept })
  return kept
}

export type BrowserColorScheme = "light" | "dark"

export function isBrowserColorScheme(
  value: unknown
): value is BrowserColorScheme {
  return value === "light" || value === "dark"
}

function colorSchemePath(dataDir: string) {
  return join(dataDir, "browser", "color-scheme.json")
}

function readColorScheme(dataDir: string): BrowserColorScheme {
  try {
    const stored = JSON.parse(
      readFileSync(colorSchemePath(dataDir), "utf8")
    ) as { colorScheme?: unknown }
    return isBrowserColorScheme(stored.colorScheme)
      ? stored.colorScheme
      : "light"
  } catch {
    return "light"
  }
}

type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>

export type BrowserHandoff = { questionId: string; reason: string }

type Session = {
  context: BrowserContext
  pages: Map<string, Page>
  active?: string
  nextTab: number
  fileChooser?: FileChooser
  downloads?: SavedDownload[]
  saving?: Set<Promise<void>>
}

export type SavedDownload = { path: string } | { error: string; name: string }

export async function addCookiesSafely(
  context: BrowserContext,
  cookies: ImportedCookie[]
) {
  if (cookies.length === 0) return
  try {
    await context.addCookies(cookies)
  } catch {
    for (const cookie of cookies)
      await context.addCookies([cookie]).catch(() => undefined)
  }
}

export type BrowserFile = { name: string; mimeType: string; buffer: Buffer }

const SNAPSHOT_SCRIPT = `(() => {
  const selector = 'a[href], button, input, select, textarea, summary, [role], [onclick], [contenteditable=""], [contenteditable="true"], [tabindex]:not([tabindex="-1"])'
  const visible = (element) => {
    const rect = element.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0) return false
    const style = getComputedStyle(element)
    return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) !== 0
  }
  const name = (element) => {
    const label = element.getAttribute("aria-label") || element.getAttribute("title") || element.getAttribute("placeholder") || element.getAttribute("alt") || ""
    if (label) return label
    if (element.id) {
      const forLabel = document.querySelector('label[for="' + CSS.escape(element.id) + '"]')
      if (forLabel) return forLabel.innerText
    }
    return (element.innerText || element.value || "").toString()
  }
  document.querySelectorAll("[data-smith-ref]").forEach((element) => element.removeAttribute("data-smith-ref"))
  const lines = []
  let ref = 0
  for (const element of document.querySelectorAll(selector)) {
    if (!visible(element) || lines.length >= 300) continue
    ref += 1
    element.setAttribute("data-smith-ref", String(ref))
    const tag = element.tagName.toLowerCase()
    const role = element.getAttribute("role") || (tag === "a" ? "link" : tag === "input" ? "input:" + (element.type || "text") : tag)
    const text = name(element).replace(/\\s+/g, " ").trim().slice(0, 80)
    const extras = []
    if (tag === "a" && element.getAttribute("href")) extras.push("href=" + element.getAttribute("href").slice(0, 80))
    if ("value" in element && element.value && tag !== "button") extras.push("value=" + JSON.stringify(String(element.value).slice(0, 40)))
    if (element.checked) extras.push("checked")
    if (element.disabled) extras.push("disabled")
    lines.push("[" + ref + "] " + role + (text ? ' "' + text + '"' : "") + (extras.length ? " " + extras.join(" ") : ""))
  }
  const headings = [...document.querySelectorAll("h1, h2, h3")].filter(visible).slice(0, 20).map((element) => element.tagName.toLowerCase() + ": " + element.innerText.replace(/\\s+/g, " ").trim().slice(0, 100))
  const text = (document.body?.innerText || "").replace(/\\n{3,}/g, "\\n\\n").trim().slice(0, 4000)
  return { title: document.title, headings, elements: lines, text }
})()`

export type PageSnapshot = {
  url: string
  title: string
  headings: string[]
  elements: string[]
  text: string
}

export class BrowserManager implements AgentBrowser {
  readonly #dataDir: string
  readonly #headless: () => boolean
  #browser: Promise<Browser> | undefined
  #current: Browser | undefined
  readonly #sessions = new Map<number, Promise<Session>>()
  readonly #lastUsed = new Map<number, number>()
  readonly #idleMs: number | undefined
  #headed = false
  readonly #reaper: NodeJS.Timeout
  readonly #listeners = new Map<number, Set<() => void>>()
  readonly #handoffs = new Map<number, BrowserHandoff>()
  #imported: Promise<ImportedCookieStore | undefined> | undefined
  #colorScheme: BrowserColorScheme
  #colorSchemeSave: Promise<void> = Promise.resolve()
  readonly #launchBrowser: (() => Promise<Browser>) | undefined

  constructor(
    dataDir: string,
    headless: () => boolean,
    options: { idleMs?: number; launch?: () => Promise<Browser> } = {}
  ) {
    this.#dataDir = dataDir
    this.#headless = headless
    this.#idleMs = options.idleMs
    this.#launchBrowser = options.launch
    this.#colorScheme = readColorScheme(dataDir)
    this.#reaper = setInterval(
      () => void this.closeIdle(),
      Math.min(60_000, this.#idleMs ?? IDLE_MS)
    )
    this.#reaper.unref()
  }

  #touch(conversationId: number) {
    this.#lastUsed.set(conversationId, Date.now())
  }

  touch(conversationId: number) {
    if (this.#sessions.has(conversationId)) this.#touch(conversationId)
  }

  watch(conversationId: number, listener: () => void) {
    let listeners = this.#listeners.get(conversationId)
    if (!listeners) {
      listeners = new Set()
      this.#listeners.set(conversationId, listeners)
    }
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) this.#listeners.delete(conversationId)
    }
  }

  #emit(conversationId: number) {
    for (const listener of this.#listeners.get(conversationId) ?? []) {
      try {
        listener()
      } catch {}
    }
  }

  isOpen(conversationId: number) {
    return this.#sessions.has(conversationId)
  }

  handoff(conversationId: number) {
    return this.#handoffs.get(conversationId)
  }

  startHandoff(conversationId: number, handoff: BrowserHandoff) {
    this.#handoffs.set(conversationId, handoff)
    this.#emit(conversationId)
    return () => {
      if (this.#handoffs.get(conversationId) !== handoff) return
      this.#handoffs.delete(conversationId)
      this.#touch(conversationId)
      this.#emit(conversationId)
    }
  }

  async activePage(conversationId: number) {
    const session = await this.#sessions
      .get(conversationId)
      ?.catch(() => undefined)
    const id = session?.active
    const page = id ? session.pages.get(id) : undefined
    return id && page && !page.isClosed() ? { id, page } : undefined
  }

  async fileChooser(conversationId: number) {
    const session = await this.#sessions
      .get(conversationId)
      ?.catch(() => undefined)
    const chooser = session?.fileChooser
    return chooser && !chooser.page().isClosed()
      ? { multiple: chooser.isMultiple() }
      : undefined
  }

  async answerFileChooser(conversationId: number, files: BrowserFile[]) {
    const session = await this.#sessions
      .get(conversationId)
      ?.catch(() => undefined)
    const chooser = session?.fileChooser
    if (!session || !chooser) return false
    delete session.fileChooser
    this.#touch(conversationId)
    try {
      await chooser.setFiles(chooser.isMultiple() ? files : files.slice(0, 1))
    } finally {
      this.#emit(conversationId)
    }
    return true
  }

  async upload(
    conversationId: number,
    page: Page,
    target: ReturnType<Page["locator"]>,
    paths: string[],
    timeout: number
  ) {
    const chooser = await uploadFiles(page, target, paths, timeout)
    if (!chooser) return
    const session = await this.#sessions.get(conversationId)
    if (session?.fileChooser === chooser) delete session.fileChooser
    this.#emit(conversationId)
  }

  #track(conversationId: number, session: Session, id: string, page: Page) {
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) this.#emit(conversationId)
    })
    page.on("load", () => this.#emit(conversationId))
    if (!this.#headed)
      page.on("filechooser", (chooser) => {
        session.fileChooser = chooser
        this.#emit(conversationId)
      })
    page.on("download", (download) => {
      const saving = (session.saving ??= new Set())
      const done = saveDownload(download, downloadsDir()).then((saved) => {
        ;(session.downloads ??= []).push(saved)
        saving.delete(done)
        this.#emit(conversationId)
      })
      saving.add(done)
    })
    page.on("close", () => {
      if (session.fileChooser?.page() === page) delete session.fileChooser
      if (session.pages.get(id) !== page) return
      session.pages.delete(id)
      if (session.active === id)
        session.active = [...session.pages.keys()].at(-1)
      this.#emit(conversationId)
    })
  }

  #addPage(conversationId: number, session: Session, page: Page) {
    const id = `t${session.nextTab++}`
    session.pages.set(id, page)
    this.#track(conversationId, session, id, page)
    return id
  }

  async takeDownloads(conversationId: number) {
    const session = await this.#sessions
      .get(conversationId)
      ?.catch(() => undefined)
    if (session?.saving?.size)
      await Promise.race([
        Promise.allSettled(session.saving),
        new Promise((done) => setTimeout(done, DOWNLOAD_WAIT_MS)),
      ])
    const downloads = session?.downloads ?? []
    if (session) delete session.downloads
    return downloads
  }

  get stats() {
    return { contexts: this.#sessions.size, running: Boolean(this.#browser) }
  }

  async closeIdle(now = Date.now(), idleOverrideMs?: number) {
    for (const id of this.#sessions.keys()) {
      const idleMs =
        idleOverrideMs ??
        this.#idleMs ??
        (this.#headed ? HEADED_IDLE_MS : IDLE_MS)
      if (now - (this.#lastUsed.get(id) ?? 0) < idleMs) continue
      if (this.#handoffs.has(id)) continue
      await this.closeSession(id).catch(() => undefined)
    }
    if (this.#sessions.size > 0 || !this.#browser) return
    const browser = await this.#browser.catch(() => undefined)
    if (this.#sessions.size > 0) return
    this.#browser = undefined
    if (this.#current === browser) this.#current = undefined
    await browser?.close().catch(() => undefined)
  }

  #statePath(conversationId: number) {
    return join(this.#dataDir, "browser", `${conversationId}.json`)
  }

  get colorScheme() {
    return this.#colorScheme
  }

  async setColorScheme(scheme: BrowserColorScheme) {
    if (scheme === this.#colorScheme) return false
    this.#colorScheme = scheme
    const save = this.#colorSchemeSave.then(async () => {
      await mkdir(join(this.#dataDir, "browser"), { recursive: true })
      await writeFile(
        colorSchemePath(this.#dataDir),
        JSON.stringify({ colorScheme: this.#colorScheme })
      )
    })
    this.#colorSchemeSave = save.catch((error: unknown) => {
      console.error("[smith] could not save the browser color scheme:", error)
    })
    for (const session of await this.#openSessions())
      for (const page of session.context.pages())
        await this.#applyColorScheme(page)
    await this.#colorSchemeSave
    return true
  }

  async #applyColorScheme(page: Page) {
    if (page.isClosed()) return
    await page
      .emulateMedia({ colorScheme: this.#colorScheme })
      .catch(() => undefined)
  }

  async #launchChrome(headless: boolean) {
    if (this.#launchBrowser) return this.#launchBrowser()
    const executablePath = findChrome()
    if (!executablePath)
      throw new Error(
        "No Chrome, Chromium, Brave, or Edge found. Install Chrome, or set SMITH_BROWSER_PATH."
      )
    const { chromium } = await import("playwright-core")
    return chromium.launch({
      executablePath,
      headless,
      args: ["--no-first-run", "--no-default-browser-check"],
    })
  }

  async #launch() {
    const headless = this.#headless()
    const browser = await this.#launchChrome(headless)
    this.#current = browser
    this.#headed = !headless
    browser.on("disconnected", () => {
      if (this.#current !== browser) return
      this.#current = undefined
      this.#browser = undefined
      const ids = [...this.#sessions.keys()]
      this.#sessions.clear()
      this.#lastUsed.clear()
      for (const id of ids) this.#emit(id)
    })
    return browser
  }

  async #browserInstance() {
    this.#browser ??= this.#launch().catch((error: unknown) => {
      this.#browser = undefined
      throw error
    })
    return this.#browser
  }

  async session(conversationId: number, tabs: BrowserTab[] = []) {
    this.#touch(conversationId)
    let session = this.#sessions.get(conversationId)
    if (!session) {
      session = (async () => {
        const browser = await this.#browserInstance()
        const statePath = this.#statePath(conversationId)
        const storageState = existsSync(statePath)
          ? (JSON.parse(await readFile(statePath, "utf8")) as StorageState)
          : undefined
        const imported = (await this.#importedStore())?.cookies ?? []
        const colorScheme = this.#colorScheme
        const context = await browser.newContext({
          viewport: { width: 1280, height: 800 },
          deviceScaleFactor: 2,
          colorScheme,
          ...(storageState
            ? { storageState: { ...storageState, cookies: [] } }
            : {}),
        })
        context.on("page", (page) => {
          if (this.#colorScheme !== colorScheme)
            void this.#applyColorScheme(page)
        })
        await addCookiesSafely(
          context,
          mergeCookies(imported, storageState?.cookies ?? [])
        )
        const created: Session = { context, pages: new Map(), nextTab: 1 }
        for (const tab of tabs) {
          const page = await context.newPage()
          created.pages.set(tab.id, page)
          this.#track(conversationId, created, tab.id, page)
          created.nextTab = Math.max(
            created.nextTab,
            Number(tab.id.replace(/\D/g, "")) + 1
          )
          await page
            .goto(tab.url, { waitUntil: "domcontentloaded", timeout: 30_000 })
            .catch(() => undefined)
        }
        created.active = tabs.at(-1)?.id
        context.on("page", (page) => {
          setTimeout(() => {
            if ([...created.pages.values()].includes(page)) return
            if (page.isClosed()) return
            created.active = this.#addPage(conversationId, created, page)
            this.#emit(conversationId)
          }, 0)
        })
        return created
      })().catch((error: unknown) => {
        this.#sessions.delete(conversationId)
        throw error
      })
      this.#sessions.set(conversationId, session)
      void session.then(
        () => this.#emit(conversationId),
        () => undefined
      )
    }
    return session
  }

  async page(conversationId: number, tabs: BrowserTab[]) {
    const session = await this.session(conversationId, tabs)
    const page = session.active ? session.pages.get(session.active) : undefined
    if (!page || page.isClosed())
      throw new Error(
        "No open tab. Open a page with the browser open action first."
      )
    return { session, page }
  }

  async open(
    conversationId: number,
    tabs: BrowserTab[],
    url: string,
    newTab: boolean
  ) {
    const session = await this.session(conversationId, tabs)
    let id = !newTab ? session.active : undefined
    let page = id ? session.pages.get(id) : undefined
    if (!page || page.isClosed()) {
      page = await session.context.newPage()
      id = this.#addPage(conversationId, session, page)
    }
    session.active = id
    this.#emit(conversationId)
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 })
    await page
      .waitForLoadState("networkidle", { timeout: 5000 })
      .catch(() => undefined)
    return { id: id!, page }
  }

  snapshot(page: Page): Promise<PageSnapshot> {
    return snapshotPage(page)
  }

  async tabs(
    conversationId: number
  ): Promise<{ tabs: BrowserTab[]; active?: string }> {
    const session = await this.#sessions.get(conversationId)
    if (!session) return { tabs: [] }
    const tabs: BrowserTab[] = []
    for (const [id, page] of session.pages) {
      if (page.isClosed()) {
        session.pages.delete(id)
        continue
      }
      const favicon = await pageFavicon(page)
      tabs.push({
        id,
        url: page.url(),
        title: await page.title().catch(() => ""),
        ...(favicon ? { favicon } : {}),
      })
    }
    return { tabs, ...(session.active ? { active: session.active } : {}) }
  }

  async switchTab(conversationId: number, id: string) {
    this.#touch(conversationId)
    const session = await this.#sessions.get(conversationId)
    const page = session?.pages.get(id)
    if (!session || !page || page.isClosed()) throw new Error(`No tab ${id}`)
    session.active = id
    await page.bringToFront()
    this.#emit(conversationId)
    return page
  }

  async closeTab(conversationId: number, id: string) {
    this.#touch(conversationId)
    const session = await this.#sessions.get(conversationId)
    const page = session?.pages.get(id)
    if (!session || !page) throw new Error(`No tab ${id}`)
    await page.close()
    session.pages.delete(id)
    if (session.active === id) session.active = [...session.pages.keys()].at(-1)
    this.#emit(conversationId)
  }

  async persist(conversationId: number) {
    const session = await this.#sessions.get(conversationId)
    if (session) await this.#save(conversationId, session)
  }

  async #save(conversationId: number, session: Session) {
    await mkdir(join(this.#dataDir, "browser"), { recursive: true })
    const state = await session.context.storageState()
    const imported = (await this.#importedStore())?.cookies ?? []
    await writeFile(
      this.#statePath(conversationId),
      JSON.stringify({
        ...state,
        cookies: withoutImported(state.cookies, imported),
      })
    )
  }

  #importedStore() {
    this.#imported ??= readImportedCookies(this.#dataDir)
    return this.#imported
  }

  async importStatus() {
    const store = await this.#importedStore()
    return store
      ? {
          imported: store.cookies.length > 0,
          count: store.cookies.length,
          source: store.source,
          importedAt: store.importedAt,
        }
      : { imported: false, count: 0 }
  }

  async #openSessions() {
    const sessions = await Promise.all(
      [...this.#sessions.values()].map((pending) =>
        pending.catch(() => undefined)
      )
    )
    return sessions.filter((session) => session !== undefined)
  }

  async importCookies(cookies: ImportedCookie[], source: ImportSource) {
    const previous = (await this.#importedStore())?.cookies ?? []
    const store: ImportedCookieStore = {
      version: 1,
      importedAt: new Date().toISOString(),
      source,
      cookies: mergeCookies(previous, cookies),
    }
    await writeImportedCookies(this.#dataDir, store)
    this.#imported = Promise.resolve(store)
    for (const session of await this.#openSessions()) {
      const own = withoutImported(
        await session.context.cookies().catch(() => []),
        previous
      )
      const keys = new Set(own.map(cookieKey))
      await addCookiesSafely(
        session.context,
        cookies.filter((cookie) => !keys.has(cookieKey(cookie)))
      )
    }
    return store
  }

  async removeImportedCookies() {
    const previous = (await this.#importedStore())?.cookies ?? []
    await removeImportedCookieFile(this.#dataDir)
    this.#imported = Promise.resolve(undefined)
    if (previous.length === 0) return
    const values = new Map(
      previous.map((cookie) => [cookieKey(cookie), cookie.value])
    )
    for (const session of await this.#openSessions()) {
      const cookies = await session.context.cookies().catch(() => [])
      for (const cookie of cookies) {
        if (values.get(cookieKey(cookie)) !== cookie.value) continue
        await session.context
          .clearCookies({
            name: cookie.name,
            domain: cookie.domain,
            path: cookie.path,
          })
          .catch(() => undefined)
      }
    }
  }

  async closeSession(conversationId: number) {
    const pending = this.#sessions.get(conversationId)
    if (!pending) return
    this.#sessions.delete(conversationId)
    this.#lastUsed.delete(conversationId)
    const session = await pending.catch(() => undefined)
    if (!session) return
    await this.#save(conversationId, session).catch(() => undefined)
    await session.context.close().catch(() => undefined)
    this.#emit(conversationId)
  }

  async shutdown() {
    clearInterval(this.#reaper)
    for (const id of this.#sessions.keys())
      await this.persist(id).catch(() => undefined)
    this.#sessions.clear()
    const browser = await this.#browser?.catch(() => undefined)
    this.#browser = undefined
    await browser?.close().catch(() => undefined)
  }
}

export interface AgentBrowser {
  page(conversationId: number, tabs: BrowserTab[]): Promise<{ page: Page }>
  open(
    conversationId: number,
    tabs: BrowserTab[],
    url: string,
    newTab: boolean
  ): Promise<{ id: string; page: Page }>
  snapshot(page: Page): Promise<PageSnapshot>
  takeDownloads(conversationId: number): Promise<SavedDownload[]>
  upload(
    conversationId: number,
    page: Page,
    target: ReturnType<Page["locator"]>,
    paths: string[],
    timeout: number
  ): Promise<void>
  session(conversationId: number, tabs?: BrowserTab[]): Promise<unknown>
  switchTab(conversationId: number, id: string): Promise<unknown>
  closeTab(conversationId: number, id: string): Promise<void>
  tabs(conversationId: number): Promise<{ tabs: BrowserTab[]; active?: string }>
}

export async function snapshotPage(page: Page): Promise<PageSnapshot> {
  const result = (await page.evaluate(SNAPSHOT_SCRIPT)) as Omit<
    PageSnapshot,
    "url"
  >
  return { url: page.url(), ...result }
}

export async function uploadFiles(
  page: Page,
  target: ReturnType<Page["locator"]>,
  paths: string[],
  timeout: number
) {
  const isInput = await target
    .evaluate(
      (element: { tagName: string; type?: string }) =>
        element.tagName === "INPUT" && element.type === "file"
    )
    .catch(() => false)
  if (isInput) {
    await target.setInputFiles(paths, { timeout })
    return undefined
  }
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser", { timeout }),
    target.click({ timeout }),
  ])
  await chooser.setFiles(paths)
  return chooser
}

export function formatSnapshot(snapshot: PageSnapshot, maxElements = 150) {
  return [
    `${snapshot.title || "(no title)"} — ${snapshot.url}`,
    snapshot.headings.length
      ? `Headings:\n${snapshot.headings.join("\n")}`
      : "",
    `Interactive elements (use ref with the browser actions):\n${snapshot.elements.slice(0, maxElements).join("\n") || "(none)"}${snapshot.elements.length > maxElements ? `\n…and ${snapshot.elements.length - maxElements} more` : ""}`,
    `Text:\n${snapshot.text}`,
  ]
    .filter(Boolean)
    .join("\n\n")
}

const DOWNLOAD_WAIT_MS = 30_000

export function downloadsDir() {
  return process.env.SMITH_DOWNLOADS_DIR || join(homedir(), "Downloads")
}

export function freeDownloadPath(dir: string, suggested: string) {
  const name = basename(suggested).replace(/^\.+/, "") || "download"
  const dot = name.lastIndexOf(".")
  const stem = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ""
  let path = join(dir, name)
  for (let n = 2; existsSync(path); n += 1)
    path = join(dir, `${stem} (${n})${ext}`)
  return path
}

async function saveDownload(
  download: Download,
  dir: string
): Promise<SavedDownload> {
  const name = download.suggestedFilename()
  try {
    await mkdir(dir, { recursive: true })
    const path = freeDownloadPath(dir, name)
    await download.saveAs(path)
    return { path }
  } catch (error) {
    return {
      name,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}
