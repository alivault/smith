import assert from "node:assert/strict"
import { readdir, readFile, stat, utimes, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { test } from "node:test"

import type { ImageContent } from "@earendil-works/pi-ai"
import type { ImageProcessor } from "@earendil-works/pi-durable/tools"

import { HostBridge } from "../src/extensions/host.ts"
import { createBrowserExtension } from "../src/plugins/builtin/browser.ts"
import { BrowserManager, findChrome } from "../src/services/browser.ts"
import {
  imageKey,
  keepingOriginals,
  OriginalImages,
} from "../src/services/original-images.ts"
import {
  ctx,
  openHarness,
  tempDir,
  TEST_MODEL,
  type Script,
} from "./support.ts"
import { pluginServicesForTest } from "./plugin-services.ts"

const base64 = (text: string) => Buffer.from(text).toString("base64")

/** The width and height of a PNG, from its header. */
function pngSize(bytes: Buffer) {
  assert.equal(bytes.subarray(1, 4).toString(), "PNG")
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

void test("a kept original is found by the bytes of its model image", async () => {
  const dir = join(await tempDir("smith-originals-"), "images")
  const originals = new OriginalImages(dir)
  const model = { data: base64("small") }
  assert.equal(await originals.find(Buffer.from("small")), undefined)
  await originals.keep(model, {
    bytes: Buffer.from("large original"),
    mimeType: "image/jpeg",
  })
  const found = await originals.find(Buffer.from("small"))
  assert.equal(found?.mimeType, "image/jpeg")
  assert.equal(found?.size, "large original".length)
  assert.equal(found?.path, join(dir, `${imageKey(Buffer.from("small"))}.jpg`))
  assert.equal(await readFile(found.path, "utf8"), "large original")
  // A type that a browser could run (SVG) is not kept.
  await originals.keep(
    { data: base64("other") },
    { bytes: Buffer.from("<svg/>"), mimeType: "image/svg+xml" }
  )
  assert.equal(await originals.find(Buffer.from("other")), undefined)
  // A second keep of the same image does not write again.
  await originals.keep(model, {
    bytes: Buffer.from("changed"),
    mimeType: "image/jpeg",
  })
  assert.equal(await readFile(found.path, "utf8"), "large original")
  assert.deepEqual(await readdir(dir), [
    `${imageKey(Buffer.from("small"))}.jpg`,
  ])
})

void test("over the size cap, the least recently used originals go", async () => {
  const dir = join(await tempDir("smith-originals-"), "images")
  const originals = new OriginalImages(dir, { maxBytes: 1000 })
  const bytes = Buffer.alloc(300)
  for (const name of ["a", "b", "c"])
    await originals.keep(
      { data: base64(name) },
      { bytes, mimeType: "image/png" }
    )
  // "a" is the oldest, but a read uses it now; then "b" is the oldest.
  const at = (seconds: number) => new Date(Date.now() - seconds * 1000)
  const path = (name: string) => join(dir, `${imageKey(Buffer.from(name))}.png`)
  await utimes(path("a"), at(180), at(180))
  await utimes(path("b"), at(120), at(120))
  await utimes(path("c"), at(60), at(60))
  assert.ok(await originals.find(Buffer.from("a")))
  await new Promise((resolve) => setTimeout(resolve, 20))
  // 1200 bytes > 1000: prune to 900 or less, least recently used first.
  await originals.keep({ data: base64("d") }, { bytes, mimeType: "image/png" })
  assert.equal(await originals.find(Buffer.from("b")), undefined)
  for (const name of ["a", "c", "d"])
    assert.ok(await originals.find(Buffer.from(name)), name)
  const sizes = await Promise.all(
    (await readdir(dir)).map(async (name) => (await stat(join(dir, name))).size)
  )
  assert.ok(sizes.reduce((sum, size) => sum + size, 0) <= 900)
})

void test("the read tool's image processor keeps the original of a shrunk image", async () => {
  const dir = join(await tempDir("smith-originals-"), "images")
  const originals = new OriginalImages(dir)
  const images: ImageProcessor = {
    prepare: (bytes) =>
      Promise.resolve(
        bytes.length > 10
          ? {
              data: base64("fitted"),
              mimeType: "image/jpeg",
              resized: {
                from: { width: 4000, height: 3000 },
                to: { width: 2000, height: 1500 },
              },
            }
          : {
              data: Buffer.from(bytes).toString("base64"),
              mimeType: "image/png",
            }
      ),
  }
  const keeping = keepingOriginals(images, originals)
  const limits = { maxWidth: 2000, maxHeight: 2000, maxBytes: 1 << 20 }
  await keeping.prepare(Buffer.from("a large png file"), "image/png", limits)
  await keeping.prepare(Buffer.from("small"), "image/png", limits)
  const found = await originals.find(Buffer.from("fitted"))
  assert.equal(found?.mimeType, "image/png")
  assert.equal(await readFile(found.path, "utf8"), "a large png file")
  // An image that fits stays as it is: nothing to keep.
  assert.equal(await originals.find(Buffer.from("small")), undefined)
})

void test(
  "a browser screenshot gives the model the CSS size and keeps the 2x original",
  { skip: findChrome() ? false : "Chrome is not installed" },
  async () => {
    const dir = await tempDir("smith-originals-shot-")
    const site = createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" })
      response.end(
        "<!doctype html><title>Shot</title><h1 style='font:40px serif'>Sharp text</h1>"
      )
    })
    await new Promise<void>((done) => site.listen(0, "127.0.0.1", done))
    const port = (site.address() as AddressInfo).port
    const originals = new OriginalImages(join(dir, "images"))
    const browser = new BrowserManager(dir, () => true)
    const host = new HostBridge()
    let shot: ImageContent | undefined
    const script: Script = (messages) => {
      const last = messages.at(-1)
      if (last?.role !== "toolResult")
        return {
          tools: [
            {
              name: "browser",
              arguments: { action: "open", url: `http://127.0.0.1:${port}/` },
            },
          ],
        }
      const text = last.content.find((part) => part.type === "text")
      if (text?.type === "text" && text.text.startsWith("Tab "))
        return {
          tools: [{ name: "browser", arguments: { action: "screenshot" } }],
        }
      shot = last.content.find((part) => part.type === "image")
      return { text: "done" }
    }
    const harness = await openHarness(
      join(dir, "db.sqlite"),
      [createBrowserExtension(pluginServicesForTest(host, dir))],
      script
    )
    host.bind({
      agents: { has: () => false } as never,
      events: { push: () => undefined },
      terminals: {} as never,
      harness,
      settings: () => ({}) as never,
      browser,
      originals,
    } as never)
    try {
      const conversation = await harness.createConversation(
        { ownership: { kind: "ownerless" }, agent: { model: TEST_MODEL } },
        ctx
      )
      const turn = await conversation.submit(
        { type: "input", content: "take a screenshot" },
        ctx
      )
      await turn.wait(ctx)
      assert.ok(shot, "the model got a screenshot")
      assert.equal(shot.mimeType, "image/png")
      const model = Buffer.from(shot.data, "base64")
      assert.deepEqual(pngSize(model), { width: 1280, height: 800 })
      const original = await originals.find(model)
      assert.ok(original, "the original is kept")
      assert.equal(original.mimeType, "image/png")
      assert.deepEqual(pngSize(await readFile(original.path)), {
        width: 2560,
        height: 1600,
      })
    } finally {
      await browser.shutdown()
      await harness.close(ctx)
      site.close()
    }
  }
)

void test("a missing original falls back to nothing, and a bad folder is not an error", async () => {
  const dir = await tempDir("smith-originals-")
  const file = join(dir, "file")
  await writeFile(file, "x")
  // The folder path is a file: keep cannot write, and does not throw.
  const originals = new OriginalImages(file)
  const warn = console.warn
  console.warn = () => undefined
  try {
    await originals.keep(
      { data: base64("m") },
      { bytes: Buffer.from("o"), mimeType: "image/png" }
    )
  } finally {
    console.warn = warn
  }
  assert.equal(await originals.find(Buffer.from("m")), undefined)
})
