import { createHash } from "node:crypto"
import { mkdirSync, watch, type FSWatcher } from "node:fs"
import { readdir, readFile, stat } from "node:fs/promises"
import { dirname, join } from "node:path"

import { conversationOf } from "../../extensions/host.ts"
import type { SmithPluginHost } from "../host.ts"
import {
  discoverExternalPlugins,
  externalPluginsDir,
  type BrokenPlugin,
  type ExternalPluginEntry,
} from "./installed.ts"

const CHANGE_DELAY_MS = 120
const WATCH_DELAY_MS = 400
const MAX_ICON_BYTES = 32 * 1024
const MAX_PAGE_ERRORS = 10

export type LivePluginEvent =
  | { kind: "plugins" }
  | { kind: "data"; pluginId: string }

export type LivePluginsOptions = {
  dataDir: string
  host: SmithPluginHost
  builtinIds: readonly string[]
  isEnabled: (id: string) => boolean
}

type LivePlugin = {
  files: { page: string; code: string }
  revision: number
  icon?: string
  error?: string
  pageErrors: string[]
}

export class LivePlugins {
  readonly dir: string
  readonly #options: LivePluginsOptions
  readonly #listeners = new Set<(event: LivePluginEvent) => void>()
  readonly #live = new Map<string, LivePlugin>()
  #entries: ExternalPluginEntry[] = []
  #broken: BrokenPlugin[] = []
  #revision = Date.now()
  #work: Promise<void> = Promise.resolve()
  #watcher: FSWatcher | undefined
  #timer: NodeJS.Timeout | undefined
  #closed = false

  constructor(options: LivePluginsOptions) {
    this.#options = options
    this.dir = externalPluginsDir(options.dataDir)
  }

  entries(): readonly ExternalPluginEntry[] {
    return this.#entries
  }

  broken(): readonly BrokenPlugin[] {
    return this.#broken.filter(({ folder }) => !this.#entry(folder))
  }

  error(id: string) {
    return (
      this.#live.get(id)?.error ??
      this.#broken.find(({ folder }) => folder === id)?.error
    )
  }

  pageErrors(id: string): readonly string[] {
    return this.#live.get(id)?.pageErrors ?? []
  }

  tab(id: string) {
    const page = this.#entry(id)?.external.tab?.page
    const live = this.#live.get(id)
    if (!page || !live) return undefined
    return {
      page: page.slice(page.lastIndexOf("/") + 1),
      revision: live.revision,
      ...(live.icon ? { icon: live.icon } : {}),
    }
  }

  pageDir(id: string) {
    const entry = this.#entry(id)
    const page = entry?.external.tab?.page
    if (!entry || !page || !this.#options.isEnabled(id)) return undefined
    return join(entry.directory, dirname(page))
  }

  addPageError(id: string, revision: number, message: string) {
    const live = this.#live.get(id)
    if (!live || live.revision !== revision) return
    if (live.pageErrors.includes(message)) return
    live.pageErrors.push(message)
    live.pageErrors.splice(0, live.pageErrors.length - MAX_PAGE_ERRORS)
  }

  dataChanged(pluginId: string) {
    if (this.#entry(pluginId)) this.#emit({ kind: "data", pluginId })
  }

  async run(
    id: string,
    command: string,
    input: { agentId: string; body: Record<string, unknown> }
  ) {
    if (!this.#entry(id) || !this.#options.host.hasCommand(id, command))
      throw new Error(this.error(id) ?? `There is no command ${command}`)
    return this.#options.host.run(id, command, {
      ...input,
      conversationId: conversationOf(input.agentId),
    })
  }

  subscribe(listener: (event: LivePluginEvent) => void) {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  async open() {
    this.#watch()
    await this.refresh()
  }

  refresh() {
    return this.#enqueue(() => this.#read())
  }

  list() {
    return {
      plugins: this.#entries.map(({ manifest: { id, title } }) => {
        const error = this.error(id)
        return {
          id,
          title,
          enabled: this.#options.isEnabled(id),
          pageErrors: this.pageErrors(id),
          ...(error ? { error } : {}),
        }
      }),
      broken: this.broken(),
    }
  }

  async caughtUp() {
    await new Promise((resolve) => setTimeout(resolve, WATCH_DELAY_MS))
    await this.settled()
  }

  async settled() {
    if (this.#timer) this.#applyChanges()
    await this.#work
  }

  close() {
    this.#closed = true
    this.#watcher?.close()
    this.#watcher = undefined
    clearTimeout(this.#timer)
    this.#listeners.clear()
  }

  #entry(id: string) {
    return this.#entries.find((entry) => entry.manifest.id === id)
  }

  #enqueue(run: () => Promise<void>) {
    this.#work = this.#work.then(async () => {
      if (this.#closed) return
      try {
        await run()
      } catch (error) {
        console.warn("[smith] could not update the external plugins:", error)
      }
    })
    return this.#work
  }

  async #read() {
    const { host, dataDir, builtinIds, isEnabled } = this.#options
    const found = await discoverExternalPlugins(dataDir, (pluginId) =>
      this.#emit({ kind: "data", pluginId })
    )
    const taken = found.plugins.filter(({ manifest }) =>
      builtinIds.includes(manifest.id)
    )
    const entries = found.plugins.filter((entry) => !taken.includes(entry))
    const before = this.#entries
    this.#entries = entries
    const knownBroken = this.#broken
    this.#broken = [
      ...found.broken,
      ...taken.map(({ manifest }) => ({
        folder: manifest.id,
        error: "a plugin with that id is already installed",
      })),
    ]
    for (const { folder, error } of this.#broken)
      if (
        !knownBroken.some(
          (other) => other.folder === folder && other.error === error
        )
      )
        console.warn(`[smith] ignored external plugin ${folder}: ${error}`)
    for (const { manifest } of before) {
      if (entries.some((entry) => entry.manifest.id === manifest.id)) continue
      if (this.#broken.some(({ folder }) => folder === manifest.id)) {
        this.#entries.push(
          before.find((entry) => entry.manifest.id === manifest.id)!
        )
        continue
      }
      await host.unload(manifest.id)
      this.#live.delete(manifest.id)
    }
    for (const entry of entries) {
      const { id } = entry.manifest
      const previous = this.#live.get(id)
      const files = await pluginFingerprints(entry)
      const codeChanged = files.code !== previous?.files.code
      const enabled = isEnabled(id)
      const running = host.features().includes(id)
      let error = previous?.error
      if (!enabled) {
        if (running) await host.unload(id)
        error = undefined
      } else if (codeChanged || (!running && !error)) {
        error = await host.replace(entry.plugin).then(
          () => undefined,
          (reason: unknown) =>
            reason instanceof Error ? reason.message : String(reason)
        )
        if (error)
          console.warn(
            `[smith] could not load the external plugin ${id}: ${error}`
          )
      }
      const pageChanged = files.page !== previous?.files.page
      this.#live.set(id, {
        files,
        revision: pageChanged ? ++this.#revision : previous.revision,
        pageErrors: pageChanged ? [] : previous.pageErrors,
        ...(await this.#icon(entry)),
        ...(error ? { error } : {}),
      })
    }
    this.#emit({ kind: "plugins" })
  }

  async #icon({ directory, external }: ExternalPluginEntry) {
    if (!external.tab?.icon) return {}
    const svg = await readFile(join(directory, external.tab.icon)).catch(
      () => undefined
    )
    if (!svg || svg.length > MAX_ICON_BYTES) return {}
    return { icon: `data:image/svg+xml;base64,${svg.toString("base64")}` }
  }

  #emit(event: LivePluginEvent) {
    for (const listener of this.#listeners) listener(event)
  }

  #watch() {
    try {
      mkdirSync(this.dir, { recursive: true })
      this.#watcher = watch(
        this.dir,
        { persistent: false, recursive: true },
        () => this.#changed()
      )
      this.#watcher.on("error", (error) => {
        console.warn("[smith] cannot follow the plugin files:", error)
        this.#watcher?.close()
      })
    } catch (error) {
      console.warn("[smith] cannot follow the plugin files:", error)
    }
  }

  #changed() {
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => this.#applyChanges(), CHANGE_DELAY_MS)
    this.#timer.unref()
  }

  #applyChanges() {
    clearTimeout(this.#timer)
    this.#timer = undefined
    void this.refresh()
  }
}

export async function pluginFingerprints({
  directory,
  external: { entry, tab },
}: Pick<ExternalPluginEntry, "directory" | "external">) {
  const pageDir = tab && dirname(tab.page)
  const names = await readdir(directory, { recursive: true }).catch(
    () => [] as string[]
  )
  const files = names
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => !name.split("/").some((part) => part.startsWith(".")))
    .sort()
  const page = createHash("sha1")
  const code = createHash("sha1")
  for (const name of files) {
    const info = await stat(join(directory, name)).catch(() => undefined)
    if (!info?.isFile()) continue
    const line = `${name}:${info.size}:${info.mtimeMs}\n`
    const inPage = pageDir === "." || name.startsWith(`${pageDir}/`)
    const inCode = !inPage || pageDir === "." || name === entry
    if (inPage || inCode) page.update(line)
    if (inCode) code.update(line)
  }
  return { page: page.digest("hex"), code: code.digest("hex") }
}
