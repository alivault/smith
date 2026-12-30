/**
 * Full-size originals of the images that Smith shrinks for the model.
 *
 * The transcript keeps the image that the model gets (a browser screenshot
 * at CSS size, a pasted image fitted to 2000 px), so the session size and
 * the token cost do not change. The original goes here, in
 * `<data>/images/<key>.<ext>`, for the user's image viewer. The key is the
 * SHA-256 of the model image's bytes: a lookup needs only the image of the
 * transcript, so the entries hold no reference, and a fork or a replay finds
 * the same original. A file is written one time and never changes.
 *
 * The folder has a size cap (`DEFAULT_MAX_BYTES`): after a write that goes
 * over it, the files that were used least recently (by modification time; a
 * read touches the file) go until the folder is at 90 % of the cap. A
 * missing original is not an error: the viewer shows the model image.
 */
import { createHash, randomBytes } from "node:crypto"
import {
  mkdir,
  readdir,
  rename,
  stat,
  unlink,
  utimes,
  writeFile,
} from "node:fs/promises"
import { join } from "node:path"

import type { ImageProcessor } from "@earendil-works/pi-durable/tools"

/** 1 GiB: about 500 retina screenshots of a 1280×800 page. */
export const DEFAULT_MAX_BYTES = 1024 * 1024 * 1024

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
}

export type OriginalImage = {
  path: string
  mimeType: string
  size: number
}

/** The key of a model image: the SHA-256 of its bytes. */
export function imageKey(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex")
}

export class OriginalImages {
  readonly dir: string
  readonly #maxBytes: number
  /** The file extension of each type that the folder takes. */
  readonly #extensions: Record<string, string>
  /** The bytes in the folder; unknown until the first write scans it. */
  #total: number | undefined
  #pruning: Promise<void> | undefined

  constructor(
    dir: string,
    options: { maxBytes?: number; extensions?: Record<string, string> } = {}
  ) {
    this.dir = dir
    this.#maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES
    this.#extensions = options.extensions ?? EXTENSIONS
  }

  /**
   * Keep `original` as the full-size version of the model image `model`
   * (base64). Never throws: without the original, the viewer shows the
   * model image.
   */
  async keep(
    model: { data: string },
    original: { bytes: Uint8Array; mimeType: string }
  ) {
    const ext = this.#extensions[original.mimeType.toLowerCase()]
    if (!ext) return
    try {
      const key = imageKey(Buffer.from(model.data, "base64"))
      const path = join(this.dir, `${key}.${ext}`)
      const existing = await stat(path).catch(() => undefined)
      if (existing) {
        const now = new Date()
        await utimes(path, now, now).catch(() => undefined)
        return
      }
      await mkdir(this.dir, { recursive: true })
      const temp = join(this.dir, `.${key}.${randomBytes(4).toString("hex")}`)
      await writeFile(temp, original.bytes)
      await rename(temp, path)
      if (this.#total !== undefined) this.#total += original.bytes.byteLength
      await this.#pruneIfFull()
    } catch (error) {
      console.warn("[smith] could not keep a full-size image:", error)
    }
  }

  /** The original of the model image `modelBytes`, if the folder has it. */
  async find(modelBytes: Uint8Array) {
    return this.findKey(imageKey(modelBytes))
  }

  /** The file of a key, if the folder has it. */
  async findKey(key: string): Promise<OriginalImage | undefined> {
    for (const [mimeType, ext] of Object.entries(this.#extensions)) {
      const path = join(this.dir, `${key}.${ext}`)
      const info = await stat(path).catch(() => undefined)
      if (!info?.isFile()) continue
      // Used now: the pruning keeps it longer.
      const now = new Date()
      void utimes(path, now, now).catch(() => undefined)
      return { path, mimeType, size: info.size }
    }
    return undefined
  }

  async #pruneIfFull() {
    this.#total ??= (await this.#files()).reduce((sum, f) => sum + f.size, 0)
    if (this.#total <= this.#maxBytes) return
    this.#pruning ??= this.prune().finally(() => {
      this.#pruning = undefined
    })
    await this.#pruning
  }

  /** Delete the least recently used files until the folder is at 90 % of the cap. */
  async prune() {
    const files = await this.#files()
    let total = files.reduce((sum, file) => sum + file.size, 0)
    const target = this.#maxBytes * 0.9
    if (total > this.#maxBytes) {
      files.sort((a, b) => a.mtimeMs - b.mtimeMs)
      for (const file of files) {
        if (total <= target) break
        await unlink(file.path).catch(() => undefined)
        total -= file.size
      }
    }
    this.#total = total
  }

  async #files() {
    const names = await readdir(this.dir).catch(() => [] as string[])
    const files = await Promise.all(
      names
        .filter((name) => !name.startsWith("."))
        .map(async (name) => {
          const path = join(this.dir, name)
          const info = await stat(path).catch(() => undefined)
          return info?.isFile()
            ? { path, size: info.size, mtimeMs: info.mtimeMs }
            : undefined
        })
    )
    return files.filter((file) => file !== undefined)
  }
}

/**
 * `images` (the image processor of the `read` tool), but an image that it
 * shrinks or converts keeps its original in `originals`.
 */
export function keepingOriginals(
  images: ImageProcessor,
  originals: OriginalImages
): ImageProcessor {
  return {
    async prepare(bytes, mimeType, limits) {
      const prepared = await images.prepare(bytes, mimeType, limits)
      if (prepared && (prepared.resized || prepared.convertedFrom))
        await originals.keep(prepared, { bytes, mimeType })
      return prepared
    },
  }
}
