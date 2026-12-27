/**
 * The durable browser: Chrome through Playwright, one browser context for
 * each conversation.
 *
 * Cookies and local storage go to `<data>/browser/<conversation>.json` after
 * each action, and the open tabs to the conversation's `smith.browser`
 * document (see the browser extension). After a restart, a context is made
 * again from that file and the tabs open again at their URLs.
 *
 * Pages are read through a list of the visible interactive elements, each
 * with a number (`ref`) that actions use.
 *
 * A context that no tool used for `IDLE_MS` closes (its cookies are saved
 * first; a visible Chrome waits `HEADED_IDLE_MS`, as the user may use its
 * window, for example to log in), and Chrome closes when no context remains. The next tool call
 * opens them again.
 *
 * Cookies imported from the user's own browser
 * (services/browser-cookie-import.ts) go to every context first, under the
 * conversation's own cookies. A conversation saves only the cookies that
 * are not the same as an imported cookie.
 *
 * Pages follow the color scheme of the user's Smith theme
 * (`prefers-color-scheme`). The web client reports it; the scheme goes to
 * `<data>/browser/color-scheme.json`, so a restart keeps it.
 */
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

/** Names to look up in PATH, for systems such as NixOS without /usr/bin. */
const CHROME_COMMANDS = [
  "google-chrome",
  "google-chrome-stable",
  "chromium",
  "chromium-browser",
  "brave",
  "microsoft-edge",
]

// A file, not `existsSync`: in some sandboxes access() passes for a path
// that does not exist.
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

/** Close a conversation's context after this long without use. */
const IDLE_MS = 10 * 60 * 1000
/** The idle time when Chrome is visible. */
const HEADED_IDLE_MS = 60 * 60 * 1000

export type BrowserTab = {
  id: string
  url: string
  title: string
  /** The page's icon as a data URL, when it has a small one. */
  favicon?: string
}

/** A favicon larger than this is not kept (it goes into the agent's state). */
const FAVICON_MAX_CHARS = 48_000

/**
 * Runs in the page (a string, because the server code has no DOM types):
 * the page's icon as a data URL, or "".
 */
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

/** The favicon of each page, found again only when its address changes. */
const pageFavicons = new WeakMap<Page, { url: string; icon: string }>()

/**
 * The favicon of a page as a data URL, read inside the page, so it also
 * works for localhost and pages behind a login. Empty when there is none.
 */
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

/** The `prefers-color-scheme` that the pages get. */
export type BrowserColorScheme = "light" | "dark"

export function isBrowserColorScheme(
  value: unknown
): value is BrowserColorScheme {
  return value === "light" || value === "dark"
}

function colorSchemePath(dataDir: string) {
  return join(dataDir, "browser", "color-scheme.json")
}

/** The saved color scheme; light when there is none. */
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

/** A request of the agent for the user to use its browser. */
export type BrowserHandoff = { questionId: string; reason: string }

type Session = {
  context: BrowserContext
  pages: Map<string, Page>
  active?: string
  nextTab: number
  /**
   * A file dialog that a page opened. Chrome runs without a window, so
   * the dialog does not show: the live view asks the user for the files.
   */
  fileChooser?: FileChooser
  /** Files that pages downloaded since the agent last read them. */
  downloads?: SavedDownload[]
  /** Downloads that are still being saved. */
  saving?: Set<Promise<void>>
}

export type SavedDownload = { path: string } | { error: string; name: string }

/**
 * Add cookies to a context. Chrome refuses some cookies; one bad cookie must
 * not stop the others.
 */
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

/** A file from the user, for a file dialog or a drop. */
export type BrowserFile = { name: string; mimeType: string; buffer: Buffer }

/** The script that numbers interactive elements and describes them. */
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
  /** Whether the running Chrome is visible. */
  #headed = false
  readonly #reaper: NodeJS.Timeout
  /** Listeners for changes of a conversation's tabs (the live view). */
  readonly #listeners = new Map<number, Set<() => void>>()
  /** Open handoffs: their contexts do not close when idle. */
  readonly #handoffs = new Map<number, BrowserHandoff>()
  /** The imported cookies, read from their file on first use. */
  #imported: Promise<ImportedCookieStore | undefined> | undefined
  /** The color scheme of the pages: the last one that a client reported. */
  #colorScheme: BrowserColorScheme
  /** Writes of the color scheme, one after the other. */
  #colorSchemeSave: Promise<void> = Promise.resolve()
  /** Starts Chrome; tests give a fake. */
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

  /** Mark a conversation's browser as used, for example by the user. */
  touch(conversationId: number) {
    if (this.#sessions.has(conversationId)) this.#touch(conversationId)
  }

  /**
   * Call `listener` when a conversation's context opens or closes, or its
   * tabs change: a new tab, a closed tab, another active tab, or a new page
   * in a tab. Returns a function that stops it.
   */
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
      } catch {
        // A listener must not stop the others.
      }
    }
  }

  /** Whether a conversation has an open context. */
  isOpen(conversationId: number) {
    return this.#sessions.has(conversationId)
  }

  /** The open handoff of a conversation. */
  handoff(conversationId: number) {
    return this.#handoffs.get(conversationId)
  }

  /**
   * Start a handoff: the user uses the browser. The context stays open
   * until the returned function ends the handoff.
   */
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

  /** The active tab of an open context, without opening one. */
  async activePage(conversationId: number) {
    const session = await this.#sessions
      .get(conversationId)
      ?.catch(() => undefined)
    const id = session?.active
    const page = id ? session.pages.get(id) : undefined
    return id && page && !page.isClosed() ? { id, page } : undefined
  }

  /** Whether a page of a conversation waits for files, and how many. */
  async fileChooser(conversationId: number) {
    const session = await this.#sessions
      .get(conversationId)
      ?.catch(() => undefined)
    const chooser = session?.fileChooser
    return chooser && !chooser.page().isClosed()
      ? { multiple: chooser.isMultiple() }
      : undefined
  }

  /**
   * Give files to the open file dialog, or close it with no files. Returns
   * false when no dialog is open.
   */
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

  /**
   * Upload files from paths on this machine, for the agent: set them on a
   * file input, or click the element and answer the dialog that it opens.
   */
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

  /** Keep the tabs of a context in step with its pages, and tell watchers. */
  #track(conversationId: number, session: Session, id: string, page: Page) {
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) this.#emit(conversationId)
    })
    page.on("load", () => this.#emit(conversationId))
    // A listener stops Chrome's own file dialog. A visible Chrome shows
    // the dialog in its window, so only a Chrome without a window has one.
    if (!this.#headed)
      page.on("filechooser", (chooser) => {
        session.fileChooser = chooser
        this.#emit(conversationId)
      })
    // Playwright keeps a download in a temp folder that goes away with the
    // context: save it in the Downloads folder, as a browser does.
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

  /** The downloads of a conversation since the last call, and forget them. */
  async takeDownloads(conversationId: number) {
    const session = await this.#sessions
      .get(conversationId)
      ?.catch(() => undefined)
    // Wait for the downloads that are still being saved, for a while.
    if (session?.saving?.size)
      await Promise.race([
        Promise.allSettled(session.saving),
        new Promise((done) => setTimeout(done, DOWNLOAD_WAIT_MS)),
      ])
    const downloads = session?.downloads ?? []
    if (session) delete session.downloads
    return downloads
  }

  /** The number of open contexts, and whether Chrome runs. */
  get stats() {
    return { contexts: this.#sessions.size, running: Boolean(this.#browser) }
  }

  /**
   * Close the contexts that no tool used for the idle time, then Chrome when
   * no context remains.
   */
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
    // A tool can open a context while this waits.
    if (this.#sessions.size > 0) return
    this.#browser = undefined
    if (this.#current === browser) this.#current = undefined
    await browser?.close().catch(() => undefined)
  }

  #statePath(conversationId: number) {
    return join(this.#dataDir, "browser", `${conversationId}.json`)
  }

  /** The color scheme that pages get. */
  get colorScheme() {
    return this.#colorScheme
  }

  /**
   * Set the color scheme of the pages: open pages change now, and new pages
   * and contexts get it. The scheme is one for the machine, not one for each
   * viewer: when viewers use different themes, the last one to report wins.
   * Returns false when the scheme did not change.
   */
  async setColorScheme(scheme: BrowserColorScheme) {
    if (scheme === this.#colorScheme) return false
    this.#colorScheme = scheme
    // A failed save loses the scheme only at a restart: the pages have it.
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
      // An old Chrome that closed while idle: a new one may run already.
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

  /** The context of a conversation; reopens saved tabs after a restart. */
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
          // Screenshots for the user's image viewer are sharp on a retina
          // screen; the model gets them at CSS size (`plugins/builtin/browser.ts`).
          deviceScaleFactor: 2,
          colorScheme,
          ...(storageState
            ? { storageState: { ...storageState, cookies: [] } }
            : {}),
        })
        // A page that opens after the scheme changed gets the new scheme:
        // the context keeps the scheme that it was made with.
        context.on("page", (page) => {
          if (this.#colorScheme !== colorScheme)
            void this.#applyColorScheme(page)
        })
        // The imported cookies first; the conversation's own cookies win.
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
        // A page that a page opens (a popup, a link to a new window) gets a
        // tab, and becomes the active tab. A tab that Smith opens is in the
        // map before this runs.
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

  /** The tabs of a conversation, for its document. */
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

  /** Save cookies and local storage of a conversation's context. */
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

  /** Whether cookies are imported, how many, from where, and when. */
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

  /** The open contexts. */
  async #openSessions() {
    const sessions = await Promise.all(
      [...this.#sessions.values()].map((pending) =>
        pending.catch(() => undefined)
      )
    )
    return sessions.filter((session) => session !== undefined)
  }

  /**
   * Save imported cookies for all contexts. They replace imported cookies
   * with the same name, domain, and path. Open contexts get them now,
   * except where a context has its own cookie.
   */
  async importCookies(cookies: ImportedCookie[], source: ImportSource) {
    const previous = (await this.#importedStore())?.cookies ?? []
    const store: ImportedCookieStore = {
      version: 1,
      importedAt: new Date().toISOString(),
      source,
      // The new cookies win.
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

  /**
   * Remove the imported cookies: the file, and the cookies in open contexts
   * that are still the same as an imported cookie. The files of the
   * conversations do not change: they do not hold imported cookies.
   */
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
    // Out of the map first, so a tool that comes now opens a new context.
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

/**
 * What the `browser` tool needs from a browser: the agent's own browser
 * (`BrowserManager`) or a tab of the user (`services/user-tab.ts`).
 */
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
  /** Make sure that the browser is ready. */
  session(conversationId: number, tabs?: BrowserTab[]): Promise<unknown>
  switchTab(conversationId: number, id: string): Promise<unknown>
  closeTab(conversationId: number, id: string): Promise<void>
  tabs(conversationId: number): Promise<{ tabs: BrowserTab[]; active?: string }>
}

/** Read a page: title, headings, numbered interactive elements, text. */
export async function snapshotPage(page: Page): Promise<PageSnapshot> {
  // Read the title from the same document. A second Playwright title()
  // call can wait for an isolated world on a tab Chrome already had open.
  const result = (await page.evaluate(SNAPSHOT_SCRIPT)) as Omit<
    PageSnapshot,
    "url"
  >
  return { url: page.url(), ...result }
}

/**
 * Set files on a file input, or click the element and answer the dialog
 * that it opens. Returns the dialog, if one opened.
 */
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

/** How long a browser action waits for a download to be saved. */
const DOWNLOAD_WAIT_MS = 30_000

/** Where the agent's browser saves downloads: `SMITH_DOWNLOADS_DIR`, else ~/Downloads. */
export function downloadsDir() {
  return process.env.SMITH_DOWNLOADS_DIR || join(homedir(), "Downloads")
}

/** A file name in `dir` that is free: "name.ext", else "name (2).ext", ... */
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
