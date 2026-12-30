/**
 * A chat message that the user sends while an `ask_user` question waits
 * answers the question, with its images, on Smith's real `Agents` class. It
 * is not sent again as a user message.
 */
import assert from "node:assert/strict"
import { join } from "node:path"
import { test } from "node:test"

import { createRegistry, Harness } from "@earendil-works/pi-durable"
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node"

import {
  AgentMetaDoc,
  Agents,
  conversationIdOf,
  publicId,
} from "../src/core/agents.ts"
import type { Runtime } from "../src/core/runtime.ts"
import { DEFAULT_SETTINGS } from "../src/core/settings.ts"
import { Viewers } from "../src/core/viewers.ts"
import { EventHub } from "../src/events.ts"
import { createAskExtension } from "../src/extensions/ask.ts"
import { HostBridge, type HostServices } from "../src/extensions/host.ts"
import { parseSummary } from "../src/machines/manager.ts"
import {
  ctx,
  lastToolResult,
  scriptedModels,
  tempDir,
  TEST_MODEL,
  type Script,
} from "./support.ts"

// A 1x1 PNG.
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=="

async function eventually(check: () => boolean, ms = 8000) {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Timed out")
    await new Promise((done) => setTimeout(done, 25))
  }
}

/** A real `Agents` with one agent that asks a text question. */
async function asker() {
  const dir = await tempDir("smith-ask-test-")
  const script: Script = (messages) =>
    lastToolResult(messages) !== undefined
      ? { text: "Thanks." }
      : {
          tools: [
            {
              name: "ask_user",
              arguments: { question: "Which one?", kind: "text" },
            },
          ],
        }
  const registry = createRegistry()
  const host = new HostBridge()
  registry.install(createAskExtension(host))
  const { NodeExecutionEnv } =
    await import("@earendil-works/pi-durable/env/node")
  const harness = await Harness.open(
    await openNodeSqliteStorage(join(dir, "smith.sqlite")),
    {
      models: scriptedModels(script),
      registry,
      env: () => new NodeExecutionEnv({ cwd: dir }),
    },
    ctx
  )
  host.bind({
    harness,
    agents: { meta: () => ({}) } as unknown as HostServices["agents"],
  } as HostServices)
  const create = async (name: string, meta = {}) => {
    const conversation = await harness.createConversation(
      {
        ownership: { kind: "ownerless" },
        agent: { model: TEST_MODEL, cwd: dir },
        init: async (tx, id) => {
          Object.assign(await tx.doc(AgentMetaDoc, id), {
            cwd: dir,
            name,
            nameSource: "user",
            createdAt: Date.now(),
            modifiedAt: Date.now(),
            firstMessage: "",
            messageCount: 0,
            ...meta,
          })
        },
      },
      ctx
    )
    return publicId(conversation.id)
  }
  const id = await create("Asker")
  // The folder is its worktree; the asker works there too.
  const owner = await create("Owner", {
    worktree: { repoRoot: dir, path: dir, branch: "feature" },
  })
  const runtime = {
    harness,
    registry,
    settings: { data: { ...DEFAULT_SETTINGS } },
    resources: { get: async () => ({ skills: [], prompts: [] }) },
    models: { getModel: () => undefined, getAvailableSnapshot: () => [] },
    piSettings: () => ({
      getDefaultThinkingLevel: () => "off",
      getDefaultProvider: () => undefined,
      getDefaultModel: () => undefined,
    }),
  } as unknown as Runtime
  const agents = new Agents(
    runtime,
    new EventHub(),
    new Viewers(join(dir, "v"))
  )
  await agents.load()
  return { harness, agents, id, owner }
}

/** The tool result entry and the user messages of an agent. */
async function transcript(harness: Harness, id: string) {
  const live = (await harness.conversation(conversationIdOf(id), ctx))!
  await live.waitForIdle(ctx)
  const entries = (await live.context(ctx)).entries
  const users = entries.flatMap((entry) =>
    (entry.model ?? []).filter((message) => message.role === "user")
  )
  const result = entries.find((entry) => entry.kind === "pi.tool-result")
  const content = (
    result!.model![0] as {
      content: Array<{ type: string; text?: string }>
    }
  ).content
  return { users, content }
}

void test("a worktree stays while another agent works in it", async () => {
  const { harness, agents, id, owner } = await asker()
  try {
    await agents.prompt(id, { message: "Ask me", images: [] })
    await eventually(() => agents.needsInput(id))
    await assert.rejects(
      agents.removeWorktree(owner, false),
      /"Asker" works in this worktree/
    )
    await agents.prompt(id, { message: "This one", images: [] })
    await transcript(harness, id)
    await eventually(() => !agents.isBusy(id))
    // Now only git decides. This folder is not a repository.
    await assert.rejects(
      agents.removeWorktree(owner, false),
      /uncommitted changes/
    )
    await agents.flushMeta()
  } finally {
    await harness.close(ctx)
  }
})

void test("the agent list and a machine summary have the question", async () => {
  const { harness, agents, id } = await asker()
  try {
    assert.equal(agents.summary(id, new Set()).question, undefined)
    await agents.prompt(id, { message: "Ask me", images: [] })
    await eventually(() => agents.needsInput(id))
    const question = agents.question(id)
    assert.equal(question, "Which one?")
    assert.equal(agents.summary(id, new Set()).question, question)

    await agents.prompt(id, { message: "This one", images: [] })
    await transcript(harness, id)
    await eventually(() => !agents.needsInput(id))
    assert.equal(agents.summary(id, new Set()).question, undefined)
    await agents.flushMeta()
  } finally {
    await harness.close(ctx)
  }
})

void test("a hub keeps the question of a remote agent, when it has one", () => {
  const agent = { id: "s1", title: "One", cwd: "/a", needsInput: true }
  const read = (agents: unknown) =>
    parseSummary({ hostname: "h", version: "1", projects: [], agents })?.agents
  assert.equal(
    read([{ ...agent, question: "Which?" }])?.[0]?.question,
    "Which?"
  )
  // An older server does not send it.
  assert.ok(!("question" in read([agent])![0]!))
})

void test("a chat message answers an open question once, with its images", async () => {
  const { harness, agents, id } = await asker()
  try {
    await agents.prompt(id, { message: "Ask me", images: [] })
    await eventually(() => agents.needsInput(id))

    const askedAt = agents.meta(id).turnStartedAt!
    const sent = await agents.prompt(id, {
      message: "This one",
      images: [{ mimeType: "image/png", data: PNG }],
    })
    assert.equal(sent.queued, false)
    assert.ok(
      agents.meta(id).turnStartedAt! > askedAt,
      "the time of the turn counts from the answer"
    )
    const { users, content } = await transcript(harness, id)
    assert.equal(users.length, 1, "the answer is not sent again")
    assert.equal(content[0]?.text, "The user answered in chat: This one")
    assert.equal(content.filter((part) => part.type === "image").length, 1)
    await agents.flushMeta()
  } finally {
    await harness.close(ctx)
  }
})

void test("a follow-up from another agent answers an open question; one from the user waits", async () => {
  const { harness, agents, id } = await asker()
  try {
    await agents.prompt(id, { message: "Ask me", images: [] })
    await eventually(() => agents.needsInput(id))
    // A follow-up of the user waits for the turn to end.
    const queued = await agents.prompt(id, {
      message: "Later, from the user",
      images: [],
      streamingBehavior: "followUp",
    })
    assert.equal(queued.queued, true)
    assert.equal(agents.needsInput(id), true)
    await agents.unqueue(id, queued.pendingId!)
    // A follow-up of an agent (`agents send`) answers the question.
    const sent = await agents.prompt(id, {
      message: "[Message from agent s2] This one",
      images: [],
      streamingBehavior: "followUp",
      from: "s2",
      fromAgent: true,
    })
    assert.deepEqual(sent, {
      queued: false,
      pendingId: undefined,
      answered: true,
    })
    const { users, content } = await transcript(harness, id)
    assert.equal(users.length, 1, "the answer is not sent again")
    assert.equal(
      content[0]?.text,
      "Another agent answered your question with a message: [Message from agent s2] This one"
    )
    await agents.flushMeta()
  } finally {
    await harness.close(ctx)
  }
})
