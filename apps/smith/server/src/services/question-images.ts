/**
 * The images of `ask_user` questions: the versions that the user chooses from.
 *
 * The agent names files. Smith copies them when it asks, because the user can
 * answer days later, when the agent changed or deleted its files. A copy goes
 * to `<data>/question-images/<SHA-256 of its bytes>.<ext>`, with the size cap
 * of `OriginalImages`; the user's page reads it at `/api/question-image/<key>`.
 */
import { readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { extname, resolve } from "node:path"

import type { QuestionImageFile } from "../core/questions.ts"
import { imageSize } from "./image-size.ts"
import { imageKey, OriginalImages } from "./original-images.ts"

const MAX_IMAGES = 12
const MAX_BYTES = 20 * 1024 * 1024

const TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
}

export class QuestionImages {
  readonly #store: OriginalImages

  constructor(dir: string) {
    this.#store = new OriginalImages(dir, {
      extensions: Object.fromEntries(
        Object.entries(TYPES).map(([ext, mimeType]) => [mimeType, ext.slice(1)])
      ),
    })
  }

  /**
   * Copy the images at `paths` (from `cwd`, absolute, or from ~). Returns the
   * copies by the path as it was given, or throws with a message for the model.
   */
  async keep(
    cwd: string,
    paths: readonly string[]
  ): Promise<Record<string, QuestionImageFile>> {
    const unique = [...new Set(paths)]
    if (unique.length > MAX_IMAGES)
      throw new Error(`A question can have at most ${MAX_IMAGES} images`)
    return Object.fromEntries(
      await Promise.all(
        unique.map(async (path) => [path, await this.#keepOne(cwd, path)])
      )
    )
  }

  async #keepOne(cwd: string, given: string): Promise<QuestionImageFile> {
    const path = resolve(cwd, given.trim().replace(/^~(?=\/|$)/, homedir()))
    const mimeType = TYPES[extname(path).toLowerCase()]
    if (!mimeType)
      throw new Error(
        `Not an image: ${given} (use ${Object.keys(TYPES).join(", ")})`
      )
    const info = await stat(path).catch(() => undefined)
    if (!info?.isFile()) throw new Error(`Image not found: ${given}`)
    if (info.size > MAX_BYTES)
      throw new Error(`Image is larger than 20 MB: ${given}`)
    const bytes = await readFile(path)
    const data = bytes.toString("base64")
    await this.#store.keep({ data }, { bytes, mimeType })
    const key = imageKey(bytes)
    if (!(await this.#store.findKey(key)))
      throw new Error(`Could not copy the image: ${given}`)
    return { path, url: `/api/question-image/${key}`, ...imageSize(data) }
  }

  /** The copy with this key, for the page. */
  async find(key: string) {
    return /^[0-9a-f]{64}$/.test(key) ? this.#store.findKey(key) : undefined
  }
}
