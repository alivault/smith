import assert from "node:assert/strict"
import { readdir, stat } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"

import { createNodePhotonImages } from "@earendil-works/pi-durable/images/node"

import { imageSize } from "../src/services/image-size.ts"
import { Thumbnails } from "../src/services/thumbnails.ts"
import { png } from "./fixtures/png.ts"
import { tempDir } from "./support.ts"

void test("the size of an image comes from its first bytes", async () => {
  assert.deepEqual(imageSize(png(31, 17).toString("base64")), {
    width: 31,
    height: 17,
  })
  const images = await createNodePhotonImages()
  const jpeg = await images.prepare(png(300, 200), "image/png", {
    maxWidth: 200,
    maxHeight: 200,
    maxBytes: 20_000,
  })
  assert.equal(jpeg?.mimeType, "image/jpeg")
  assert.deepEqual(imageSize(jpeg!.data), jpeg?.resized?.to)
  const gif = Buffer.alloc(40)
  gif.write("GIF89a", "latin1")
  gif.writeUInt16LE(7, 6)
  gif.writeUInt16LE(8, 8)
  assert.deepEqual(imageSize(gif.toString("base64")), { width: 7, height: 8 })
  assert.equal(imageSize("AAAA"), undefined)
  assert.equal(imageSize(Buffer.alloc(80).toString("base64")), undefined)
})

void test("a thumbnail is made once, and the oldest go at the cap", async () => {
  const dir = join(await tempDir("smith-thumbnails-"), "thumbnails")
  const images = await createNodePhotonImages()
  let made = 0
  const thumbnails = new Thumbnails(
    {
      prepare: (...args) => {
        made += 1
        return images.prepare(...args)
      },
    },
    dir,
    { maxBytes: 100_000 }
  )
  const source = () => ({ mimeType: "image/png", bytes: png(600, 400) })
  const first = source()
  const [one, same] = await Promise.all([
    thumbnails.of(first),
    thumbnails.of(first),
  ])
  assert.equal(made, 1)
  assert.deepEqual(one, same)
  assert.ok("bytes" in one && one.bytes.length < 48 * 1024)
  // Noise is hard to compress, so it can be smaller than the 480 px limit.
  assert.ok(imageSize(one.bytes.toString("base64"))!.width <= 480)
  const again = await thumbnails.of(first)
  assert.ok("path" in again)
  assert.equal(made, 1)

  for (let i = 0; i < 5; i += 1) await thumbnails.of(source())
  let total = 0
  for (const name of await readdir(dir))
    total += (await stat(join(dir, name))).size
  assert.ok(total <= 100_000, `${total} bytes`)

  // A small image has no thumbnail: the answer is the image itself.
  const small = { mimeType: "image/png", bytes: png(20, 20) }
  assert.equal(await thumbnails.of(small), small)
})
