import { constants, lstatSync, mkdirSync, realpathSync } from "node:fs"
import { cp, lstat, readdir, rm } from "node:fs/promises"
import { join, sep } from "node:path"

import { isNoProject, NO_PROJECT } from "../../../src/lib/smith/no-project.ts"

export { isNoProject, NO_PROJECT }

type AgentPlace = { cwd: string; group?: string }

const AGENT_FOLDER = /^[1-9][0-9]{0,15}$/
const DRAFT_FOLDER = "draft"
const MIN_AGE_MS = 10 * 60 * 1000

export function projectOf(place: AgentPlace) {
  return place.group ?? place.cwd
}

export function hasNoProject(place: AgentPlace) {
  return isNoProject(projectOf(place))
}

export function projectOrOwnFolder(place: AgentPlace) {
  return hasNoProject(place) ? place.cwd : projectOf(place)
}

export class PrivateFolders {
  readonly #root: string

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true })
    this.#root = join(realpathSync(dataDir), NO_PROJECT)
  }

  #folder(name: string) {
    const path = join(this.#root, name)
    mkdirSync(path, { recursive: true })
    if (!lstatSync(this.#root).isDirectory() || !lstatSync(path).isDirectory())
      throw new Error(`${path} is not a folder`)
    return path
  }

  create(conversationId: number) {
    return this.#folder(String(conversationId))
  }

  folderOf(project: string) {
    return isNoProject(project) ? this.#folder(DRAFT_FOLDER) : project
  }

  owns(path: string | undefined) {
    return Boolean(path?.startsWith(`${this.#root}${sep}`))
  }

  async copy(from: string, to: string) {
    await cp(from, to, {
      recursive: true,
      mode: constants.COPYFILE_FICLONE,
      verbatimSymlinks: true,
    })
  }

  async sweep(existing: ReadonlySet<string>, now = Date.now()) {
    const removed: string[] = []
    const root = await lstat(this.#root).catch(() => undefined)
    if (!root?.isDirectory()) return removed
    for (const entry of await readdir(this.#root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !AGENT_FOLDER.test(entry.name)) continue
      if (existing.has(entry.name)) continue
      const path = join(this.#root, entry.name)
      const info = await lstat(path).catch(() => undefined)
      if (!info || now - info.mtimeMs < MIN_AGE_MS) continue
      await rm(path, { recursive: true, force: true })
      removed.push(path)
    }
    return removed
  }
}
