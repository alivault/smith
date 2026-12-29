import assert from "node:assert/strict"
import { join } from "node:path"
import { test } from "node:test"

import { createRegistry, type ConversationId } from "@earendil-works/pi-durable"
import { LocalAgentOps } from "../src/control/agent-ops.ts"
import { AgentMetaDoc, Agents, publicId } from "../src/core/agents.ts"
import type { AgentSearch } from "../src/core/agent-search.ts"
import type { Runtime } from "../src/core/runtime.ts"
import { DEFAULT_SETTINGS } from "../src/core/settings.ts"
import { Viewers } from "../src/core/viewers.ts"
import { EventHub } from "../src/events.ts"
import {
  createAgentsExtension,
  transcriptText,
  waitingOn,
} from "../src/extensions/agents.ts"
import { HostBridge, type HostServices } from "../src/extensions/host.ts"
import { ctx, openHarness, tempDir, TEST_MODEL } from "./support.ts"

void test("only outstanding local and remote reports keep nested agents waiting across restart", async () => {
  const dir = await tempDir()
  const db = join(dir, "reports.sqlite")
  const open = async () => {
    const host = new HostBridge()
    const extension = createAgentsExtension(host)
    const harness = await openHarness(db, [extension], (messages) => ({
      text: messages.length === 1 ? "interim" : "final answer",
    }))
    const hub = new EventHub()
    const viewers = new Viewers(join(dir, "viewers"))
    const registry = createRegistry()
    registry.install(extension)
    const runtime = {
      harness,
      registry,
      settings: { data: DEFAULT_SETTINGS },
      models: { getAvailableSnapshot: () => [] },
    } as unknown as Runtime
    const agents = new Agents(runtime, hub, viewers)
    const ops = new LocalAgentOps({
      agents,
      runtime,
      hub,
      dataDir: dir,
      search: {} as AgentSearch,
    })
    return { host, extension, harness, agents, hub, viewers, ops }
  }
  // Leave the bridge unbound until restart so reports cannot be delivered yet.
  const first = await open()
  const create = async (parent?: ConversationId) => {
    const agent = await first.harness.createConversation(
      {
        ownership: { kind: "ownerless" },
        agent: { model: TEST_MODEL, cwd: dir },
        init: async (tx, id) => {
          Object.assign(await tx.doc(AgentMetaDoc, id), {
            cwd: dir,
            name: publicId(id),
            nameSource: "user",
            createdAt: Date.now(),
            modifiedAt: Date.now(),
            firstMessage: "",
            messageCount: 0,
            ...(parent ? { parent: publicId(parent) } : {}),
          })
        },
      },
      ctx
    )
    return agent
  }
  const parent = await create()
  const child = await create(parent.id)
  const leaf = await create(child.id)
  const a = publicId(parent.id)
  const b = publicId(child.id)
  const report = (owner: ConversationId, target: string, remote = false) =>
    first.harness.commit(
      (tx) =>
        tx.createTask(
          first.extension.tasks!.find(
            (task) =>
              task.definition.name ===
              (remote ? "smith.remote-child-report" : "smith.child-report")
          ) as never,
          {
            parent: Number(owner),
            child: target,
            childTitle: target,
            key: `spawn-${target}`,
            ...(remote ? { machine: "other" } : {}),
          },
          {
            ownership: { kind: "conversation" },
            conversationId: owner,
            background: true,
          }
        ),
      ctx
    )
  await first.agents.load()
  assert.equal(first.agents.waiting(a), undefined)
  const outer = await report(parent.id, b)
  const remote = await report(child.id, "s999", true)
  assert.equal(first.agents.waiting(b), "subagents")
  const inner = await report(child.id, publicId(leaf.id))
  assert.equal(first.agents.waiting(a), "subagents")
  assert.equal(first.agents.waiting(b), "subagents")
  const done = new Promise((resolve) => {
    first.hub.subscribe(({ agentId, payload }) => {
      if (agentId === b && payload.type === "agent_done")
        resolve({ waiting: payload.waiting, parent: payload.parent })
    })
  })
  await child.submit({ type: "input", content: "delegate" }, ctx)
  await child.waitForIdle(ctx)
  assert.deepEqual(await done, { waiting: "subagents", parent: a })
  assert.equal(first.viewers.isUnread(b), false)
  await first.agents.flushMeta()
  await first.harness.close(ctx)

  const { agents, harness, host, hub, ops } = await open()
  try {
    await agents.load()
    assert.equal(agents.waiting(a), "subagents")
    assert.equal(agents.waiting(b), "subagents")
    assert.equal(await waitingOn(harness, child.id, ctx), "subagents")
    const result = await ops.waitIdle({ id: b, timeoutMs: 0 })
    assert.equal(result.state, "waiting")
    assert.equal(result.waiting, "subagents")
    assert.equal(result.answer, undefined)
    // Hold the remote reply until the local task is terminal.
    let release!: () => void
    const ready = new Promise<void>((resolve) => {
      release = resolve
    })
    const connection = {
      online: true,
      profile: { label: "other" },
      request: async () => {
        await ready
        return { idle: true, answer: "remote answer", needsInput: false }
      },
    }
    host.bind({
      agents,
      harness,
      events: hub,
      machines: {
        find: () => connection,
        list: () => [],
      } as unknown as NonNullable<HostServices["machines"]>,
      terminals: {} as HostServices["terminals"],
      settings: () => DEFAULT_SETTINGS,
      dataDir: dir,
    })
    await harness.waitForTask(inner, ctx)
    release()
    assert.equal(agents.waiting(b), "subagents")
    await harness.waitForTask(remote, ctx)
    await harness.waitForTask(outer, ctx)
    assert.equal(agents.waiting(a), undefined)
    assert.equal(agents.waiting(b), undefined)
    assert.equal(await waitingOn(harness, child.id, ctx), undefined)
    await (await harness.conversation(parent.id, ctx))!.waitForIdle(ctx)
    const text = await transcriptText(
      harness,
      parent.id,
      { last: 10, includeTools: false },
      ctx
    )
    assert.match(text!.text, /final answer/)
    assert.doesNotMatch(text!.text, /interim/)
  } finally {
    await agents.flushMeta()
    await harness.close(ctx)
  }
})
