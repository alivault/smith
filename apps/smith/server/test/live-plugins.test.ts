import assert from "node:assert/strict"
import { mkdir, rm, writeFile } from "node:fs/promises"
import type { IncomingMessage } from "node:http"
import { createServer } from "node:http"
import { dirname, join } from "node:path"
import { test } from "node:test"

import { createRegistry } from "@earendil-works/pi-durable"
import type { ConversationId } from "@earendil-works/pi-durable"

import { Router } from "../src/http.ts"
import {
  LivePlugins,
  pluginFingerprints,
  type LivePluginEvent,
} from "../src/plugins/external/live.ts"
import {
  addPluginPageRoutes,
  withBridge,
} from "../src/plugins/external/page.ts"
import { SmithPluginHost } from "../src/plugins/host.ts"
import { Security } from "../src/security.ts"
import { ctx, openHarness, tempDir } from "./support.ts"

const MANIFEST = {
  id: "notes",
  title: "Notes",
  version: "1.0.0",
  apiVersion: 1,
  entry: "index.mjs",
  tab: { page: "page/index.html", icon: "page/icon.svg" },
}

const code = (answer: string) => `export default {
  tools: [{ name: "notes_${answer}", description: "Notes.", parameters: { type: "object" }, async execute() { return { text: "" } } }],
  commands: [
    { name: "read", readOnly: true, async run() { return "${answer}" } },
    { name: "slow", async run() { await new Promise((done) => setTimeout(done, 700)); return "${answer}" } },
    { name: "crash", async run() { process.exit(3) } },
  ],
}`

async function eventually(check: () => unknown, ms = 8000) {
  const deadline = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Timed out: ${String(check)}`)
    await new Promise((done) => setTimeout(done, 20))
  }
}

async function withLivePlugins(
  run: (given: {
    live: LivePlugins
    host: SmithPluginHost
    enabled: Set<string>
    events: LivePluginEvent[]
    toolNames: () => string[]
    save: (path: string, content: string) => Promise<void>
    call: (command: string) => Promise<unknown>
  }) => Promise<void>
) {
  const dataDir = await tempDir("smith-live-plugins-")
  const registry = createRegistry()
  const harness = await openHarness(
    join(dataDir, "db.sqlite"),
    [],
    () => ({ text: "" }),
    dataDir,
    undefined,
    registry
  )
  const enabled = new Set<string>()
  const host = new SmithPluginHost({
    harness,
    registry,
    settings: () => ({}),
    dataDir,
  })
  const live = new LivePlugins({
    dataDir,
    host,
    builtinIds: ["git"],
    isEnabled: (id) => enabled.has(id),
  })
  const events: LivePluginEvent[] = []
  live.subscribe((event) => events.push(event))
  await live.open()
  try {
    await run({
      live,
      host,
      enabled,
      events,
      toolNames: () =>
        registry
          .snapshot()
          .tools()
          .map(({ tool }) => tool.name),
      save: async (path, content) => {
        const file = join(live.dir, path)
        await mkdir(dirname(file), { recursive: true })
        await writeFile(file, content)
      },
      call: (command) =>
        host.run("notes", command, {
          agentId: "s1",
          conversationId: 1 as unknown as ConversationId,
          body: {},
        } as never),
    })
  } finally {
    live.close()
    await live.settled()
    await host.close()
    await harness.close(ctx)
  }
}

void test("a new plugin appears, and each saved change shows without a restart", async () => {
  await withLivePlugins(async (given) => {
    const { live, host, enabled, events, toolNames, save, call } = given
    await save("notes/index.mjs", code("one"))
    await save("notes/page/index.html", "<h1>One</h1>")
    await save("notes/page/icon.svg", "<svg/>")
    await save("notes/plugin.json", JSON.stringify(MANIFEST))
    await eventually(() => live.entries().length === 1)
    assert.ok(!host.features().includes("notes"))
    assert.equal(live.pageDir("notes"), undefined)

    enabled.add("notes")
    await live.refresh()
    assert.equal(await call("read"), "one")
    assert.deepEqual(toolNames(), ["notes_one"])
    assert.match(live.tab("notes")?.icon ?? "", /^data:image\/svg\+xml/)

    const slow = call("slow")
    await save("notes/index.mjs", code("two"))
    await eventually(() => toolNames().includes("notes_two"))
    assert.deepEqual(toolNames(), ["notes_two"])
    assert.equal(await call("read"), "two")
    assert.equal(await slow, "one", "a call that runs ends in the old code")

    await save("notes/index.mjs", "export default {")
    await eventually(() => live.error("notes"))
    assert.equal(await call("read"), "two", "the last good version stays")
    await save("notes/index.mjs", code("three"))
    await eventually(() => !live.error("notes"))
    assert.equal(await call("read"), "three")

    const before = live.tab("notes")!.revision
    live.addPageError("notes", before, "x is not defined")
    assert.deepEqual(live.pageErrors("notes"), ["x is not defined"])
    await save("notes/page/index.html", "<h1>Two</h1>")
    await eventually(() => live.tab("notes")!.revision > before)
    assert.deepEqual(live.pageErrors("notes"), [])
    live.addPageError("notes", before, "late")
    assert.deepEqual(live.pageErrors("notes"), [])

    await assert.rejects(call("crash"))
    assert.equal(await call("read"), "three", "a crash starts it again")

    events.length = 0
    await call("read")
    assert.deepEqual(events, [])
    await call("slow")
    assert.deepEqual(events, [{ kind: "data", pluginId: "notes" }])

    enabled.delete("notes")
    await live.refresh()
    assert.deepEqual(toolNames(), [])
    assert.ok(!host.features().includes("notes"))

    await rm(join(live.dir, "notes"), { recursive: true })
    await eventually(() => live.entries().length === 0)
  })
})

void test("broken plugins and those with the id of a built-in one are named", async () => {
  await withLivePlugins(async ({ live, save }) => {
    await save("bad/plugin.json", "{")
    await save("git/plugin.json", JSON.stringify({ ...MANIFEST, id: "git" }))
    await save(
      "outside/plugin.json",
      JSON.stringify({ ...MANIFEST, id: "outside", tab: { page: "../a.html" } })
    )
    await live.refresh()
    assert.deepEqual(
      live.broken().map(({ folder }) => folder),
      ["bad", "outside", "git"]
    )
    assert.deepEqual(live.entries(), [])
  })
})

void test("a page comes with its policy and only from its own folder", async () => {
  await withLivePlugins(async ({ live, enabled, save }) => {
    await save("notes/index.mjs", code("one"))
    await save("notes/page/index.html", "<!doctype html><head><title>N</title>")
    await save("notes/page/app.js", "smith.run('read')")
    await save("notes/plugin.json", JSON.stringify(MANIFEST))
    enabled.add("notes")
    await live.refresh()
    const router = new Router()
    addPluginPageRoutes(router, live)
    const server = createServer((request, response) => {
      void router.handle(request, response).then((handled) => {
        if (!handled) response.writeHead(404).end()
      })
    })
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
    const { port } = server.address() as { port: number }
    const get = (path: string) =>
      fetch(`http://127.0.0.1:${port}/api/plugins/notes/page/${path}`)
    try {
      const page = await get("index.html")
      const policy = page.headers.get("content-security-policy") ?? ""
      assert.match(policy, /^sandbox allow-scripts(?!.*allow-same-origin)/)
      assert.match(policy, /connect-src 'none'/)
      assert.match(await page.text(), /<head><script>.*smith/s)
      assert.equal(await (await get("app.js")).text(), "smith.run('read')")
      assert.equal((await get("..%2Findex.mjs")).status, 404)
      assert.equal((await get("missing.js")).status, 404)
      enabled.delete("notes")
      await live.refresh()
      assert.equal((await get("index.html")).status, 404)
    } finally {
      server.close()
    }
  })
})

void test("a sandboxed page can read only page files", () => {
  const security = new Security("127.0.0.1")
  const check = (method: string, url: string, origin = "null") =>
    security.check({
      method,
      url,
      headers: { host: "127.0.0.1:3141", origin },
    } as unknown as IncomingMessage)
  check("GET", "/api/plugins/notes/page/app.js?v=1")
  check("GET", "/m/m_1/api/plugins/notes/page/app.js")
  for (const [method, url] of [
    ["GET", "/api/plugins"],
    ["GET", "/api/plugins/notes/read"],
    ["POST", "/api/plugins/notes/page/app.js"],
    ["POST", "/api/prompt"],
  ] as const)
    assert.throws(() => check(method, url), /Cross-origin/)
  assert.throws(
    () => check("GET", "/api/plugins/notes/page/a.js", "https://evil.example"),
    /Cross-origin/
  )
})

void test("the bridge comes before the scripts of the page", () => {
  assert.match(withBridge("<script>a()</script>"), /^<script>\(\(\) => /)
  assert.match(
    withBridge("<!doctype html><html><head lang=x><script>a()"),
    /<head lang=x><script>\(\(\) => .*<script>a\(\)/s
  )
})

void test("only real changes count, and a page does not start the code again", async () => {
  const directory = await tempDir("smith-plugin-files-")
  await mkdir(join(directory, "page"))
  const code = join(directory, "index.mjs")
  const page = join(directory, "page", "index.html")
  await writeFile(code, "a")
  await writeFile(page, "a")
  const read = () => pluginFingerprints({ directory, external: MANIFEST })
  const first = await read()
  await writeFile(join(directory, "page", ".index.html.swp"), "draft")
  assert.deepEqual(await read(), first)

  await writeFile(page, "a longer page")
  const second = await read()
  assert.equal(second.code, first.code)
  assert.notEqual(second.page, first.page)

  await writeFile(code, "longer code")
  const third = await read()
  assert.notEqual(third.code, second.code)
  assert.notEqual(third.page, second.page)
})
