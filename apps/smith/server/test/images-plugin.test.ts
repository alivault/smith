import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"

import { createModels, type Message } from "@earendil-works/pi-ai"
import {
  createRegistry,
  Harness,
  type EntryDraft,
} from "@earendil-works/pi-durable"
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node"

import { AgentMetaDoc, publicId } from "../src/core/agents.ts"
import { HostBridge } from "../src/extensions/host.ts"
import {
  imagesPlugin,
  requestOf,
  type CatalogImage,
  type CatalogRequest,
  type CatalogTurn,
} from "../src/plugins/builtin/images.ts"
import { SmithPluginHost } from "../src/plugins/host.ts"
import { png } from "./fixtures/png.ts"
import { ctx, tempDir } from "./support.ts"

const image = (width = 4, height = 3) => ({
  type: "image" as const,
  mimeType: "image/png",
  data: png(width, height).toString("base64"),
})

let clock = Date.UTC(2026, 0, 1)
const now = () => (clock += 1000)

const user = (text: string, ...images: ReturnType<typeof image>[]) => ({
  kind: "pi.user",
  model: [
    {
      role: "user",
      timestamp: now(),
      content: [{ type: "text", text }, ...images],
    } as Message,
  ],
})

let calls = 0
/** An assistant message with a tool call, and its result. */
const tool = (
  name: string,
  args: Record<string, unknown>,
  content: unknown[],
  details?: unknown
): EntryDraft[] => {
  const id = `call-${++calls}`
  return [
    {
      kind: "pi.assistant",
      model: [
        {
          role: "assistant",
          content: [{ type: "toolCall", id, name, arguments: args }],
          timestamp: now(),
        } as unknown as Message,
      ],
    },
    {
      kind: "pi.tool-result",
      model: [
        {
          role: "toolResult",
          toolCallId: id,
          toolName: name,
          isError: false,
          timestamp: now(),
          content,
          ...(details ? { details } : {}),
        } as unknown as Message,
      ],
    },
  ]
}
const read = (path: string) =>
  tool("read", { path }, [{ type: "text", text: "Read image" }, image()])

async function seeded(
  data: string,
  build: (seed: {
    agent(name: string, meta?: object): Promise<string>
    add(agent: string, ...entries: EntryDraft[]): Promise<string[]>
  }) => Promise<void>
) {
  const harness = await Harness.open(
    await openNodeSqliteStorage(join(data, "smith.sqlite")),
    { models: createModels(), registry: createRegistry() },
    ctx
  )
  try {
    await build({
      agent: async (name, meta = {}) => {
        const conversation = await harness.createConversation(
          {
            ownership: { kind: "ownerless" },
            agent: { cwd: data },
            init: async (tx, id) => {
              Object.assign(await tx.doc(AgentMetaDoc, id), {
                cwd: data,
                name,
                createdAt: now(),
                modifiedAt: now(),
                firstMessage: name,
                messageCount: 1,
                ...meta,
              })
            },
          },
          ctx
        )
        return publicId(conversation.id)
      },
      add: (agent, ...entries) =>
        harness.commit(async (tx) => {
          const ids: string[] = []
          for (const entry of entries)
            ids.push(
              String(
                (await tx.appendEntry(Number(agent.slice(1)) as never, entry))
                  .id
              )
            )
          return ids
        }, ctx),
    })
  } finally {
    await harness.close(ctx)
  }
}

async function withServer(
  data: string,
  run: (url: string) => Promise<void>,
  disabledPlugins: string[] = []
) {
  await writeFile(
    join(data, "settings.json"),
    JSON.stringify({ disabledPlugins })
  )
  await rm(join(data, "server.json"), { force: true })
  const server = spawn(
    process.execPath,
    [
      "dist/smith-server.mjs",
      "serve",
      "--port",
      "0",
      "--data-dir",
      data,
      "--web-dir",
      "none",
    ],
    {
      env: { ...process.env, PI_CODING_AGENT_DIR: join(data, "agent") },
      stdio: ["ignore", "pipe", "pipe"],
    }
  )
  let log = ""
  server.stdout.on("data", (chunk) => (log += String(chunk)))
  server.stderr.on("data", (chunk) => (log += String(chunk)))
  const exited = new Promise<void>((done) => server.once("exit", () => done()))
  try {
    let port: number | undefined
    for (let i = 0; i < 100 && !port; i += 1) {
      if (server.exitCode !== null) throw new Error(log)
      await new Promise((done) => setTimeout(done, 100))
      port = await readFile(join(data, "server.json"), "utf8").then(
        (text) => (JSON.parse(text) as { port: number }).port,
        () => undefined
      )
    }
    assert.ok(port, log)
    await run(`http://127.0.0.1:${port}`)
  } finally {
    server.kill("SIGTERM")
    await exited
  }
}

type Page = {
  images: CatalogImage[]
  requests: CatalogRequest[]
  total: number
  all: number
  next?: string
}

async function list(url: string, agent: string, query = ""): Promise<Page> {
  const response = await fetch(
    `${url}/api/plugins/images/list?agent=${agent}${query}`
  )
  assert.equal(response.status, 200)
  return (await response.json()) as Page
}

const post = async (url: string, body: unknown) => {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  assert.equal(response.status, 200, await response.clone().text())
  return (await response.json()) as Record<string, unknown>
}

const names = (page: Page) =>
  page.images.map((entry) => entry.path?.split("/").at(-1) ?? entry.source)

void test("the catalog: groups, order, sources, pages, and each image once", async () => {
  const data = await tempDir("smith-images-test-")
  let main = ""
  let requests: string[] = []
  let archived = ""
  let nested = ""
  await seeded(data, async ({ agent, add }) => {
    main = await agent("Main")
    requests = await add(main, user("Make it like this", image(), image()))
    await add(main, ...read("shots/one.png"), ...read("/abs/two.png"))
    archived = await agent("Contrast", { parent: main, archived: true })
    await add(archived, user("Look"), ...read("sub.png"))
    nested = await agent("Nested", { parent: archived })
    await add(nested, user("Look"), ...read("nested.png"))
    // A report is not a request: the images after it stay in the group.
    await add(
      main,
      user(`[Subagent ${archived}: done] Contrast\nAll good.`),
      ...read("three.png")
    )
    // The details have the image of the content once more.
    await add(
      main,
      ...tool("browser", { action: "screenshot" }, [image()], {
        kind: "image",
        data: `data:image/png;base64,${image().data}`,
      }),
      ...tool("show", {}, [{ type: "text", text: "shown" }], {
        kind: "image",
        title: "The plan",
        data: `data:image/png;base64,${image(9, 5).data}`,
      })
    )
    const [second] = await add(main, user("Darker"))
    requests.push(second!)
    await add(
      main,
      {
        kind: "pi.compaction",
        model: [
          {
            role: "user",
            content: [{ type: "text", text: "Summary" }, image()],
            timestamp: now(),
          },
        ],
      },
      ...read("four.png"),
      ...tool("ask_user", {}, [{ type: "text", text: "This" }, image()])
    )
  })
  await withServer(data, async (url) => {
    const turns = await fetch(
      `${url}/api/plugins/images/turns?agent=${main}`
    ).then(
      (response) =>
        response.json() as Promise<{ turns: CatalogTurn[]; all: number }>
    )
    assert.deepEqual(
      turns.turns.map(({ id, text, count }) => [id, text, count]),
      [
        [requests[1], "Darker", 2],
        [requests[0], "Make it like this", 9],
      ]
    )
    assert.equal(turns.all, 11)
    const turn = await list(url, main, `&request=${requests[1]}`)
    assert.deepEqual(names(turn), ["user", "four.png"])
    assert.equal(turn.total, 2)
    assert.equal((await list(url, main, "&request=1")).total, 0)

    const page = await list(url, main)
    assert.deepEqual(names(page), [
      "user",
      "four.png",
      "agent",
      "agent",
      "three.png",
      "nested.png",
      "sub.png",
      "two.png",
      "one.png",
      "user",
      "user",
    ])
    assert.equal(page.total, 11)
    assert.equal(page.all, 11)
    assert.equal(page.next, undefined)
    assert.deepEqual(
      page.requests.map(({ id, text }) => [id, text]),
      [
        [requests[1], "Darker"],
        [requests[0], "Make it like this"],
      ]
    )
    assert.deepEqual(
      page.images.map(({ request }) => requests.indexOf(request!)),
      [1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    )
    const shown = page.images[2]!
    assert.equal(shown.index, "details")
    assert.equal(shown.title, "The plan")
    assert.deepEqual([shown.width, shown.height], [9, 5])
    assert.equal(page.images[8]!.path, join(data, "shots/one.png"))
    assert.equal(page.images[7]!.path, "/abs/two.png")
    assert.deepEqual(
      page.images
        .slice(5, 7)
        .map(({ agentId, subagent }) => [agentId, subagent]),
      [
        [nested, "Nested"],
        [archived, "Contrast"],
      ]
    )
    assert.deepEqual(
      page.images.slice(-2).map(({ index }) => index),
      ["0", "1"]
    )

    // Pages: together the same images, also when a page ends in an entry.
    const paged: string[] = []
    let next: string | undefined
    do {
      const part = await list(
        url,
        main,
        `&limit=2${next ? `&before=${next}` : ""}`
      )
      assert.equal(part.total, 11)
      paged.push(...part.images.map(({ id }) => id))
      next = part.next
    } while (next)
    assert.deepEqual(
      paged,
      page.images.map(({ id }) => id)
    )

    // The search: the file, the title, the subagent and the user message.
    const search = async (text: string, more = "") =>
      list(url, main, `&q=${encodeURIComponent(text)}${more}`)
    assert.deepEqual(names(await search("SHOTS/one")), ["one.png"])
    assert.equal((await search("the plan")).images[0]?.title, "The plan")
    assert.deepEqual(names(await search("contrast")), ["sub.png"])
    const darker = await search(" darker ")
    assert.deepEqual(names(darker), ["user", "four.png"])
    assert.deepEqual(names(await search("darker four")), ["four.png"])
    assert.deepEqual([darker.total, darker.all], [2, 11])
    const none = await search("darker one.png")
    assert.deepEqual([none.total, none.all], [0, 11])
    assert.equal((await search("like this", "&limit=2")).images.length, 2)

    // Every image of the list has data on the image route, also small.
    for (const { agentId, entryId, index } of page.images)
      for (const size of ["", "?size=thumb", "?size=full"]) {
        const response = await fetch(
          `${url}/api/agent-image/${agentId}/${entryId}/${index}${size}`
        )
        assert.equal(response.status, 200)
        assert.equal(response.headers.get("content-type"), "image/png")
      }
    assert.equal(
      (await fetch(`${url}/api/agent-image/${main}/99999/0`)).status,
      404
    )

    // The message of an image is the one that called the tool.
    const place = (await (
      await fetch(
        `${url}/api/agent/locate?agent=${main}&entry=${page.images[8]!.entryId}`
      )
    ).json()) as { id: string; index: number; callId: string }
    assert.equal(place.index, 1)
    assert.equal(place.id, `entry:${Number(page.images[8]!.entryId) - 1}`)
    assert.match(place.callId, /^call-/)
  })
})

void test("stars stay after a restart and an edit; the edit drops the images after it", async () => {
  const data = await tempDir("smith-images-test-")
  let main = ""
  let second = ""
  await seeded(data, async ({ agent, add }) => {
    main = await agent("Main")
    await add(main, user("First"), ...read("one.png"))
    ;[second] = (await add(main, user("Second"), ...read("two.png"))) as [
      string,
    ]
    const sub = await agent("Sub", { parent: main })
    await add(sub, user("Look"), ...read("sub.png"))
  })
  await withServer(data, async (url) => {
    const page = await list(url, main)
    assert.deepEqual(names(page), ["sub.png", "two.png", "one.png"])
    // The clients that show the agent hear of a star.
    const abort = new AbortController()
    const events = await fetch(`${url}/events?context=page&agent=${main}`, {
      signal: abort.signal,
    })
    for (const { id } of page.images)
      await post(`${url}/api/plugins/images/star?agent=${main}`, {
        id,
        starred: true,
      })
    const reader = events.body!.getReader()
    let text = ""
    while (!/"agent_extensions"[^\n]*"images"/.test(text))
      text += Buffer.from((await reader.read()).value ?? []).toString()
    abort.abort()
    await post(`${url}/api/plugins/images/star?agent=${main}`, {
      id: page.images[1]!.id,
      starred: false,
    })
  })
  await withServer(data, async (url) => {
    assert.deepEqual(names(await list(url, main, "&starred=1")), [
      "sub.png",
      "one.png",
    ])
    const edit = await post(
      `${url}/api/agent/tree?agent=${main}&context=page`,
      {
        targetId: second,
        clientEditor: true,
      }
    )
    const replacement = String(edit.agentId)
    assert.notEqual(replacement, main)
    const page = await list(url, replacement)
    assert.deepEqual(names(page), ["sub.png", "one.png"])
    assert.deepEqual(
      page.images.map(({ starred }) => starred),
      [true, true]
    )
    // The image route takes the shared entry from the replacement too.
    const kept = page.images[1]!
    assert.equal(kept.agentId, replacement)
    assert.equal(
      (
        await fetch(
          `${url}/api/agent-image/${replacement}/${kept.entryId}/${kept.index}`
        )
      ).status,
      200
    )
  })
})

void test("without the plugin there is no feature and no list", async () => {
  const data = await tempDir("smith-images-test-")
  let main = ""
  await seeded(data, async ({ agent, add }) => {
    main = await agent("Main")
    await add(main, user("First"), ...read("one.png"))
  })
  const features = async (url: string) => {
    const response = await fetch(`${url}/api/client/manifest`)
    const manifest = (await response.json()) as {
      capabilities: { features: string[] }
    }
    return manifest.capabilities.features
  }
  await withServer(data, async (url) =>
    assert.ok((await features(url)).includes("images"))
  )
  await withServer(
    data,
    async (url) => {
      assert.ok(!(await features(url)).includes("images"))
      assert.equal(
        (await fetch(`${url}/api/plugins/images/list?agent=${main}`)).status,
        404
      )
    },
    ["images"]
  )
})

void test("a new image of a subagent tells the agents above it, one time", async () => {
  const data = await tempDir("smith-images-test-")
  const harness = await Harness.open(
    await openNodeSqliteStorage(join(data, "smith.sqlite")),
    { models: createModels(), registry: createRegistry() },
    ctx
  )
  const conversation = () =>
    harness.createConversation(
      { ownership: { kind: "ownerless" }, agent: { cwd: data } },
      ctx
    )
  const parent = await conversation()
  const child = await conversation()
  const host = new HostBridge()
  const told: string[] = []
  let heard = () => {}
  const parents: Record<string, string | undefined> = {
    [publicId(parent.id)]: undefined,
    [publicId(child.id)]: publicId(parent.id),
  }
  host.bind({
    harness,
    agents: {
      current: (id: string) => id,
      has: (id: string) => id in parents,
      meta: (id: string) => ({ parent: parents[id] }),
      extensionStateChanged: (id: string, kind: string) => {
        told.push(`${id} ${kind}`)
        if (told.length === 2) heard()
      },
    },
  } as never)
  const plugins = new SmithPluginHost({
    harness,
    registry: createRegistry(),
    settings: () => ({}),
    dataDir: data,
    host,
  })
  try {
    await plugins.load([imagesPlugin])
    await plugins.start()
    const done = new Promise<void>((resolve) => (heard = resolve))
    await harness.commit(async (tx) => {
      await tx.appendEntry(parent.id, user("No image"))
      for (const entry of [...read("a.png"), ...read("b.png")])
        await tx.appendEntry(child.id, entry)
    }, ctx)
    await done
    assert.deepEqual(told, [
      `${publicId(child.id)} images`,
      `${publicId(parent.id)} images`,
    ])
  } finally {
    await plugins.close()
    await harness.close(ctx)
  }
})

void test("the request of an image is the last one before it", () => {
  const requests = [3, 10, 20].map((entry) => ({ entry, text: "" }))
  assert.equal(requestOf(requests, 2), undefined)
  assert.equal(requestOf(requests, 3)?.entry, 3)
  assert.equal(requestOf(requests, 19)?.entry, 10)
  assert.equal(requestOf(requests, 90)?.entry, 20)
})
