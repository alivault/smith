/**
 * Small versions of the images in conversations, for grids of many images:
 * about 20 KB each, where the image of the model has some hundred.
 *
 * The first request makes the thumbnail, with the image processor of the
 * `read` tool (in its worker thread). It stays in `<data>/thumbnails`, by the
 * SHA-256 of the image, with a size cap as the full-size originals have (see
 * `original-images.ts`). The folder can be deleted at any time.
 */
import type { ImageProcessor } from "@earendil-works/pi-durable/tools"

import {
  imageKey,
  OriginalImages,
  type OriginalImage,
} from "./original-images.ts"

/** About 5,000 thumbnails. */
const DEFAULT_MAX_BYTES = 128 * 1024 * 1024

/**
 * 480 px wide is sharp in a column of 240 px on a 2x screen. The height can
 * be more, so the top part of a tall page stays sharp too. An image that is
 * larger than `maxBytes` (base64) as PNG becomes JPEG.
 */
const LIMITS = { maxWidth: 480, maxHeight: 1440, maxBytes: 64 * 1024 }

export type ImageAnswer = { mimeType: string; bytes: Buffer } | OriginalImage

export class Thumbnails {
  readonly #processor: ImageProcessor
  readonly #store: OriginalImages
  readonly #making = new Map<string, Promise<ImageAnswer>>()

  constructor(
    processor: ImageProcessor,
    dir: string,
    options: { maxBytes?: number } = {}
  ) {
    this.#processor = processor
    this.#store = new OriginalImages(dir, {
      maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
    })
  }

  /** The thumbnail of an image, or the image itself when it is small. */
  async of(image: { mimeType: string; bytes: Buffer }): Promise<ImageAnswer> {
    const found = await this.#store.find(image.bytes)
    if (found) return found
    const key = imageKey(image.bytes)
    const running = this.#making.get(key)
    if (running) return running
    const making = this.#make(image).finally(() => this.#making.delete(key))
    this.#making.set(key, making)
    return making
  }

  async #make(image: { mimeType: string; bytes: Buffer }) {
    const small = await this.#processor
      .prepare(image.bytes, image.mimeType, LIMITS)
      .catch(() => undefined)
    // The image fits already, or the processor cannot read it.
    if (!small || (!small.resized && !small.convertedFrom)) return image
    const thumbnail = {
      mimeType: small.mimeType,
      bytes: Buffer.from(small.data, "base64"),
    }
    if (thumbnail.bytes.length >= image.bytes.length) return image
    await this.#store.keep({ data: image.bytes.toString("base64") }, thumbnail)
    return thumbnail
  }
}
