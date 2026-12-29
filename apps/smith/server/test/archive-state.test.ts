/**
 * An open view of an archived agent knows that the agent is archived: the
 * `state_sync` has `archived: true`, and archive and restore publish a new
 * state to the views that show the agent. The agent that made it reads its
 * list of subagents again.
 */
import assert from "node:assert/strict"
import { join } from "node:path"
import { test } from "node:test"

import { createRegistry, Harness } from "@earendil-works/pi-durable"
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node"

import { AgentMetaDoc, Agents, publicId } from "../src/core/agents.ts"
import type { Runtime } from "../src/core/runtime.ts"
import { DEFAULT_SETTINGS } from "../src/core/settings.ts"
import { Viewers } from "../src/core/viewers.ts"
import { EventHub, type ServerEvent } from "../src/events.ts"
import { ctx, scriptedModels, tempDir, TEST_MODEL } from "./support.ts"

async function eventually<T>(read: () => T | undefined, ms = 5000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const value = read()
    if (value !== undefined) return value
    await new Promise((done) => setTimeout(done, 25))
  }
  throw new Error("Timed out")
}

void test("state_sync shows that an agent is archived", async () => {
  const dir = await tempDir("smith-archive-state-test-")
  const registry = createRegistry()
  const { NodeExecutionEnv } =
    await import("@earendil-works/pi-durable/env/node")
  const harness = await Harness.open(
    await openNodeSqliteStorage(join(dir, "smith.sqlite")),
    {
      models: scriptedModels(() => ({ text: "unused" })),
      registry,
      env: () => new NodeExecutionEnv({ cwd: dir }),
    },
    ctx
  )
  try {
    const create = async (parent?: string) => {
      const conversation = await harness.createConversation(
        {
          ownership: { kind: "ownerless" },
          agent: { model: TEST_MODEL, cwd: dir },
          init: async (tx, id) => {
            Object.assign(await tx.doc(AgentMetaDoc, id), {
              cwd: dir,
              name: "Archive me",
              nameSource: "user",
              createdAt: Date.now(),
              modifiedAt: Date.now(),
              firstMessage: "",
              messageCount: 0,
              ...(parent ? { parent } : {}),
            })
          },
        },
        ctx
      )
      return publicId(conversation.id)
    }
    const id = await create()
    const subagent = await create(id)
    const settings = { data: { ...DEFAULT_SETTINGS } }
    const runtime = {
      harness,
      registry,
      settings,
      resources: { get: async () => ({ skills: [], prompts: [] }) },
      models: { getModel: () => undefined, getAvailableSnapshot: () => [] },
      piSettings: () => ({
        getDefaultThinkingLevel: () => "off",
        getDefaultProvider: () => undefined,
        getDefaultModel: () => undefined,
      }),
    } as unknown as Runtime
    const hub = new EventHub()
    const events: ServerEvent[] = []
    hub.subscribe((event) => events.push(event))
    const agents = new Agents(runtime, hub, new Viewers(join(dir, "viewers")))
    await agents.load()

    assert.equal("archived" in (await agents.stateSync(id)), false)

    const stopWatching = agents.watch(id)
    /** The `archived` field of the newest published state, after `from`. */
    const publishedArchived = (from: number) =>
      events
        .slice(from)
        .findLast(
          (event) => event.agentId === id && event.payload.type === "state_sync"
        )?.payload.archived

    let from = events.length
    agents.archive(id)
    assert.equal(
      await eventually(() => publishedArchived(from)),
      true,
      "archive publishes the state"
    )
    assert.equal((await agents.stateSync(id)).archived, true)

    from = events.length
    agents.restore(id)
    await eventually(() =>
      events
        .slice(from)
        .some(
          (event) => event.agentId === id && event.payload.type === "state_sync"
        )
        ? true
        : undefined
    )
    assert.equal(publishedArchived(from), undefined, "restore publishes")
    assert.equal("archived" in (await agents.stateSync(id)), false)

    for (const change of [
      () => agents.rename(subagent, "Renamed"),
      () => agents.archive(subagent),
      () => agents.restore(subagent),
    ]) {
      from = events.length
      change()
      assert.deepEqual(
        events
          .slice(from)
          .find(({ payload }) => payload.type === "agent_extensions")?.payload,
        { type: "agent_extensions", agentId: id, kind: "subagents" }
      )
    }

    stopWatching()
    await agents.flushMeta()
  } finally {
    await harness.close(ctx)
  }
})
