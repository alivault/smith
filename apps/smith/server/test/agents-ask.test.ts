import assert from "node:assert/strict"
import { join } from "node:path"
import { test } from "node:test"

import { createRegistry, Harness } from "@earendil-works/pi-durable"
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node"

import { LocalAgentOps } from "../src/control/agent-ops.ts"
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
  scriptedModels,
  tempDir,
  TEST_MODEL,
  type Script,
} from "./support.ts"

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg=="

async function eventually(check: () => boolean, ms = 8000) {
  const deadline = Date.now() + ms
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Timed out")
    await new Promise((done) => setTimeout(done, 25))
  }
}

async function asker() {
  const dir = await tempDir("smith-ask-test-")
  const script: Script = (messages) =>
    messages.some((message) => message.role === "toolResult")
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

void test("only the parent answers an open question; notices and other agents wait", async () => {
  const { harness, agents, id } = await asker()
  const send = (
    message: string,
    streamingBehavior: "followUp" | "steer",
    from?: { answersQuestion: boolean }
  ) =>
    agents.prompt(id, {
      message,
      images: [],
      streamingBehavior,
      ...(from ? { from: "s2", fromAgent: true, ...from } : {}),
    })
  try {
    await agents.prompt(id, { message: "Ask me", images: [] })
    await eventually(() => agents.needsInput(id))
    const waiting = [
      await send("Later, from the user", "followUp"),
      await send("[Message from agent s2] Hi", "followUp", {
        answersQuestion: false,
      }),
      await send("[Message from agent s2] Now", "steer", {
        answersQuestion: false,
      }),
    ]
    for (const sent of waiting) {
      assert.equal(sent.queued, true)
      assert.equal(sent.answered, undefined)
      assert.equal(agents.needsInput(id), true)
    }
    for (const { pendingId } of waiting) await agents.unqueue(id, pendingId!)
    assert.equal(agents.needsInput(id), true)
    const sent = await send("[Message from agent s2] This one", "followUp", {
      answersQuestion: true,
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

void test("the question stays open until the user answers; then the other agent's message follows", async () => {
  const { harness, agents, id } = await asker()
  try {
    await agents.prompt(id, { message: "Ask me", images: [] })
    await eventually(() => agents.needsInput(id))
    for (const streamingBehavior of ["steer", "followUp"] as const)
      await agents.prompt(id, {
        message: `[Message from agent s2] ${streamingBehavior}`,
        images: [],
        streamingBehavior,
        from: "s2",
        fromAgent: true,
      })
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(agents.needsInput(id), true)
    await agents.prompt(id, { message: "This one", images: [] })
    await eventually(() => !agents.isBusy(id))
    const { users, content } = await transcript(harness, id)
    assert.equal(users.length, 3)
    assert.equal(content[0]?.text, "The user answered in chat: This one")
    await agents.flushMeta()
  } finally {
    await harness.close(ctx)
  }
})

void test("a queued message answers an open question; the rest of the queue follows", async () => {
  const { harness, agents, id } = await asker()
  const later = (message: string, images: Array<Record<string, string>> = []) =>
    agents.prompt(id, { message, images, streamingBehavior: "followUp" })
  const texts = async () =>
    (await agents.pendingMessages(id)).map((message) => message.text)
  try {
    await agents.prompt(id, { message: "Ask me", images: [] })
    await eventually(() => agents.needsInput(id))
    await later("Last thing")
    const second = await later("This one", [
      { mimeType: "image/png", data: PNG },
    ])
    await agents.answerWithPending(id, second.pendingId!, undefined)
    assert.ok(!(await texts()).includes("This one"))
    await assert.rejects(
      agents.answerWithPending(id, second.pendingId!, undefined)
    )
    const { users, content } = await transcript(harness, id)
    assert.equal(users.length, 2, "the answer is not sent again")
    assert.equal(content[0]?.text, "The user answered in chat: This one")
    assert.equal(content.filter((part) => part.type === "image").length, 1)
    await agents.flushMeta()
  } finally {
    await harness.close(ctx)
  }
})

for (const held of [false, true]) {
  void test(`a ${held ? "held" : "queued"} message keeps its place when its question is closed`, async () => {
    const { harness, agents, id } = await asker()
    const pending = () => agents.pendingMessages(id)
    try {
      await agents.prompt(id, { message: "Ask me", images: [] })
      await eventually(() => agents.needsInput(id))
      for (const message of ["one", "two", "three"])
        await agents.prompt(id, {
          message,
          images: [],
          streamingBehavior: "followUp",
        })
      if (held) await agents.holdQueue(id)
      const second = (await pending())[1]!
      await assert.rejects(
        agents.answerWithPending(id, second.pendingId, "another question"),
        /already closed/
      )
      assert.deepEqual(
        (await pending()).map((message) => message.text),
        ["one", "two", "three"]
      )
      assert.equal(agents.needsInput(id), true)
      const again = (await pending())[1]!
      await agents.answerWithPending(id, again.pendingId, undefined)
      const live = (await harness.conversation(conversationIdOf(id), ctx))!
      await live.waitForIdle(ctx)
      assert.deepEqual(
        (await pending()).map((message) => message.text),
        held ? ["one", "three"] : []
      )
      await agents.flushMeta()
    } finally {
      await harness.close(ctx)
    }
  })
}

void test("an agent of another machine answers only the agents that it started, also after an edit", () => {
  const calls: Record<string, string | undefined> = {
    s5: "hub:12:call-1",
    s6: undefined,
    s7: undefined,
  }
  const ops = new LocalAgentOps({
    agents: {
      meta: (id: string) => ({ spawnedByCall: calls[id] }),
      familyIds: (id: string) => (id === "s7" ? [id] : ["s5", "s6"]),
    },
  } as unknown as ConstructorParameters<typeof LocalAgentOps>[0])
  assert.equal(ops.wasStartedBy("s5", ["s12"]), true)
  assert.equal(ops.wasStartedBy("s6", ["s30", "s12"]), true)
  assert.equal(ops.wasStartedBy("s5", ["s1"]), false)
  assert.equal(ops.wasStartedBy("s7", ["s12"]), false)
  assert.equal(ops.wasStartedBy("s5", []), false)
})
