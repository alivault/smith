import { constants, lstatSync, mkdirSync, realpathSync } from "node:fs"
import { cp } from "node:fs/promises"
import { join, sep } from "node:path"

import { isNoProject, NO_PROJECT } from "../../../src/lib/smith/no-project.ts"

export { isNoProject, NO_PROJECT }

type AgentPlace = { cwd: string; group?: string }

const DRAFT_FOLDER = "draft"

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
}
