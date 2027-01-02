import { mkdirSync, watch, type FSWatcher } from "node:fs"
import { readdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"

import {
  isThemeId,
  parseThemeFile,
  type CustomTheme,
  type ThemeFile,
} from "../../../src/lib/smith/theme-colors.ts"
import type { Router } from "../http.ts"

const MAX_FILE_BYTES = 64 * 1024
const CHANGE_DELAY_MS = 150

export type ThemeList = {
  themes: CustomTheme[]
  broken: Array<{ file: string; error: string }>
}

export class ThemeFiles {
  readonly dir: string
  readonly #listeners = new Set<() => void>()
  #watcher: FSWatcher | undefined
  #timer: NodeJS.Timeout | undefined

  constructor(dataDir: string) {
    this.dir = join(dataDir, "themes")
  }

  subscribe(listener: () => void) {
    this.#listeners.add(listener)
    this.#watch()
    return () => {
      this.#listeners.delete(listener)
      if (this.#listeners.size === 0) this.close()
    }
  }

  close() {
    this.#watcher?.close()
    this.#watcher = undefined
    clearTimeout(this.#timer)
  }

  async list(): Promise<ThemeList> {
    const files = await readdir(this.dir).catch(() => [] as string[])
    const themes: CustomTheme[] = []
    const broken: ThemeList["broken"] = []
    for (const file of files.sort()) {
      if (!file.endsWith(".json") || file.startsWith(".")) continue
      try {
        themes.push(await this.#read(file.slice(0, -".json".length)))
      } catch (error) {
        broken.push({
          file,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return { themes, broken }
  }

  async read(id: string): Promise<CustomTheme | undefined> {
    if (!isThemeId(id)) return undefined
    try {
      return await this.#read(id)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined
      throw error
    }
  }

  async save(id: string, theme: ThemeFile) {
    const path = this.#path(id)
    mkdirSync(this.dir, { recursive: true })
    const isNew = !(await readdir(this.dir)).includes(`${id}.json`)
    const draft = join(this.dir, `.${id}.${process.pid}.tmp`)
    await writeFile(draft, `${JSON.stringify(theme, null, 2)}\n`)
    await rename(draft, path)
    this.#changed()
    return { path, isNew }
  }

  async remove(id: string) {
    try {
      await rm(this.#path(id))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false
      throw error
    }
    this.#changed()
    return true
  }

  #path(id: string) {
    if (!isThemeId(id))
      throw new Error(
        "The id of a theme has only small letters, digits and -, at most 40"
      )
    return join(this.dir, `${id}.json`)
  }

  async #read(id: string): Promise<CustomTheme> {
    const text = await readFile(this.#path(id), "utf8")
    if (text.length > MAX_FILE_BYTES) throw new Error("The file is too large")
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      throw new Error("The file is not valid JSON")
    }
    return { id, ...parseThemeFile(value) }
  }

  #watch() {
    if (this.#watcher) return
    try {
      mkdirSync(this.dir, { recursive: true })
      this.#watcher = watch(this.dir, { persistent: false }, () =>
        this.#changed()
      )
      this.#watcher.on("error", () => this.close())
    } catch (error) {
      console.warn("[smith] cannot follow the theme files:", error)
    }
  }

  #changed() {
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => {
      for (const listener of this.#listeners) listener()
    }, CHANGE_DELAY_MS)
    this.#timer.unref()
  }
}

export function addThemeRoutes(router: Router, themes: ThemeFiles) {
  router.get("/api/themes", async () => ({
    ok: true,
    ...(await themes.list()),
  }))
}
