import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"

import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context"
import { createModels } from "@earendil-works/pi-ai"
import { Harness, createRegistry } from "@earendil-works/pi-durable"
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node"
import { AgentMetaDoc, publicId } from "../src/core/agents.ts"
import { tempDir } from "./support.ts"

// A 1×1 PNG.
const IMAGE =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

type StateSync = {
  type: string
  agentId?: string
  replaces?: string
  historyTotalCount?: number
  uiState?: { editorText?: string; editorImages?: unknown[] }
}

// The web puts an edited message in its composer itself (`clientEditor`):
// the answer names the replacement and carries the images, and the
// replacement's first state names the agent that it replaces and has no
// editor content that could overwrite what the user typed.
void test("an edit with the client's editor answers with the replacement", async () => {
  const data = await tempDir("smith-tree-edit-test-")
  const harness = await Harness.open(
    await openNodeSqliteStorage(join(data, "smith.sqlite")),
    { models: createModels(), registry: createRegistry() },
    ctx
  )
  let agentId = ""
  try {
    const conversation = await harness.createConversation(
      {
        ownership: { kind: "ownerless" },
        agent: { cwd: data },
        init: async (tx, id) => {
          Object.assign(await tx.doc(AgentMetaDoc, id), {
            cwd: data,
            name: "Edit",
            createdAt: Date.now(),
            modifiedAt: Date.now(),
            firstMessage: "First",
            messageCount: 2,
          })
        },
      },
      ctx
    )
    agentId = publicId(conversation.id)
    await harness.commit(async (tx) => {
      await tx.appendEntry(conversation.id, {
        kind: "pi.user",
        model: [{ role: "user", content: "First", timestamp: Date.now() }],
      })
      await tx.appendEntry(conversation.id, {
        kind: "pi.user",
        model: [
          {
            role: "user",
            content: [
              { type: "text", text: "Second" },
              { type: "image", mimeType: "image/png", data: IMAGE },
            ],
            timestamp: Date.now(),
          },
        ],
      })
    }, ctx)
  } finally {
    await harness.close(ctx)
  }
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
  server.stdout.on("data", (chunk) => {
    log += chunk.toString()
  })
  server.stderr.on("data", (chunk) => {
    log += chunk.toString()
  })
  const exited = new Promise<void>((done) => server.once("exit", () => done()))
  const abort = new AbortController()
  const timeout = setTimeout(() => abort.abort(), 15000)
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  try {
    let port: number | undefined
    for (let i = 0; i < 100; i++) {
      try {
        port = JSON.parse(
          await readFile(join(data, "server.json"), "utf8")
        ).port
        break
      } catch {
        /* Wait for startup. */
      }
      if (server.exitCode !== null) throw new Error(log)
      await new Promise((done) => setTimeout(done, 100))
    }
    assert.ok(port, log)
    const url = `http://127.0.0.1:${port}`
    const response = await fetch(
      `${url}/events?context=browser&agent=${agentId}`,
      { signal: abort.signal }
    )
    assert.equal(response.status, 200)
    reader = response.body!.getReader()
    let buffer = ""
    const decoder = new TextDecoder()
    const nextState = async (): Promise<StateSync> => {
      while (true) {
        const end = buffer.indexOf("\n\n")
        if (end >= 0) {
          const block = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          const line = block
            .split("\n")
            .find((part) => part.startsWith("data: "))
          if (!line) continue
          const event = JSON.parse(line.slice(6)) as StateSync
          if (event.type === "state_sync") return event
          continue
        }
        const chunk = await reader!.read()
        if (chunk.done) throw new Error("Event stream closed")
        buffer += decoder.decode(chunk.value, { stream: true })
      }
    }
    const first = await nextState()
    assert.equal(first.agentId, agentId)
    assert.equal(first.historyTotalCount, 2)

    const tree = (await (
      await fetch(`${url}/api/agent/tree?agent=${agentId}`)
    ).json()) as { nodes: Array<{ entry: { id: string } }> }
    const targetId = tree.nodes.at(-1)?.entry.id
    assert.ok(targetId, JSON.stringify(tree))
    const navigated = await fetch(
      `${url}/api/agent/tree?context=browser&agent=${agentId}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ targetId, clientEditor: true }),
      }
    )
    assert.equal(navigated.status, 200, await navigated.clone().text())
    const answer = (await navigated.json()) as {
      agentId?: string
      editorText?: string
      editorImages?: Array<{ mimeType: string; data: string }>
    }
    assert.ok(answer.agentId && answer.agentId !== agentId)
    assert.equal(answer.editorText, "Second")
    assert.deepEqual(answer.editorImages, [
      { mimeType: "image/png", data: IMAGE },
    ])

    let state = await nextState()
    while (state.agentId !== answer.agentId) state = await nextState()
    assert.equal(state.replaces, agentId)
    assert.equal(state.historyTotalCount, 1)
    assert.equal(state.uiState?.editorText, undefined)
    assert.equal(state.uiState?.editorImages, undefined)
  } finally {
    clearTimeout(timeout)
    abort.abort()
    await reader?.cancel().catch(() => undefined)
    server.kill("SIGTERM")
    await exited
  }
})
