import type { ImageProcessor } from "@earendil-works/pi-durable/tools"

import {
  imageKey,
  OriginalImages,
  type OriginalImage,
} from "./original-images.ts"

const DEFAULT_MAX_BYTES = 128 * 1024 * 1024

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
