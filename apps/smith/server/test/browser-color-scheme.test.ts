import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { mkdtemp, readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"

import type { Browser } from "playwright-core"

import { BrowserManager } from "../src/services/browser.ts"

const tempDir = () => mkdtemp(join(tmpdir(), "smith-browser-scheme-"))

/** A page that records its `emulateMedia` calls. */
class FakePage extends EventEmitter {
  media: Array<{ colorScheme?: string }> = []
  closed = false
  isClosed() {
    return this.closed
  }
  emulateMedia(options: { colorScheme?: string }) {
    this.media.push(options)
    return Promise.resolve()
  }
  goto() {
    return Promise.resolve(null)
  }
  waitForLoadState() {
    return Promise.resolve()
  }
  mainFrame() {
    return {}
  }
  url() {
    return "about:blank"
  }
  title() {
    return Promise.resolve("")
  }
}

class FakeContext extends EventEmitter {
  readonly options: Record<string, unknown>
  readonly #pages: FakePage[] = []
  constructor(options: Record<string, unknown>) {
    super()
    this.options = options
  }
  pages() {
    return [...this.#pages]
  }
  newPage() {
    const page = new FakePage()
    this.#pages.push(page)
    this.emit("page", page)
    return Promise.resolve(page)
  }
  addCookies() {
    return Promise.resolve()
  }
  storageState() {
    return Promise.resolve({ cookies: [], origins: [] })
  }
  close() {
    return Promise.resolve()
  }
}

class FakeBrowser extends EventEmitter {
  readonly contexts: FakeContext[] = []
  newContext(options: Record<string, unknown>) {
    const context = new FakeContext(options)
    this.contexts.push(context)
    return Promise.resolve(context)
  }
  close() {
    return Promise.resolve()
  }
}

function manager(dir: string, fake: FakeBrowser) {
  return new BrowserManager(dir, () => true, {
    idleMs: 60_000,
    launch: () => Promise.resolve(fake as unknown as Browser),
  })
}

void test("the color scheme is light first, and a change is saved", async () => {
  const dir = await tempDir()
  const browser = manager(dir, new FakeBrowser())
  try {
    assert.equal(browser.colorScheme, "light")
    assert.equal(await browser.setColorScheme("dark"), true)
    assert.equal(await browser.setColorScheme("dark"), false)
    assert.equal(browser.colorScheme, "dark")
    const saved = JSON.parse(
      await readFile(join(dir, "browser", "color-scheme.json"), "utf8")
    ) as unknown
    assert.deepEqual(saved, { colorScheme: "dark" })
  } finally {
    await browser.shutdown()
  }
  // A restart keeps it.
  const again = manager(dir, new FakeBrowser())
  try {
    assert.equal(again.colorScheme, "dark")
  } finally {
    await again.shutdown()
  }
})

void test("a new context gets the color scheme", async () => {
  const dir = await tempDir()
  const fake = new FakeBrowser()
  const browser = manager(dir, fake)
  try {
    await browser.session(1)
    assert.equal(fake.contexts[0]?.options.colorScheme, "light")
    await browser.setColorScheme("dark")
    await browser.session(2)
    assert.equal(fake.contexts[1]?.options.colorScheme, "dark")
  } finally {
    await browser.shutdown()
  }
})

void test("a change goes to open pages and to pages opened later", async () => {
  const dir = await tempDir()
  const fake = new FakeBrowser()
  const browser = manager(dir, fake)
  try {
    const { page } = await browser.open(1, [], "https://example.com/", false)
    const first = page as unknown as FakePage
    // The context has the scheme already: no call.
    assert.deepEqual(first.media, [])

    await browser.setColorScheme("dark")
    assert.deepEqual(first.media, [{ colorScheme: "dark" }])

    // A new page in the old context: the context still has light.
    const { page: next } = await browser.open(
      1,
      [],
      "https://example.com/",
      true
    )
    assert.deepEqual((next as unknown as FakePage).media, [
      { colorScheme: "dark" },
    ])

    // A closed page gets no call.
    first.closed = true
    await browser.setColorScheme("light")
    assert.deepEqual(first.media, [{ colorScheme: "dark" }])
    assert.deepEqual((next as unknown as FakePage).media, [
      { colorScheme: "dark" },
      { colorScheme: "light" },
    ])
  } finally {
    await browser.shutdown()
  }
})
