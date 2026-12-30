/**
 * The `tabs` tool asks the user's Smith window (services/window-tabs.ts):
 * the page that the user used last gets the changes and answers.
 */
import assert from "node:assert/strict"
import { test } from "node:test"

import { DEFERRED_TOOLS, summaryOf } from "../src/core/deferred.ts"
import { TABS_TOOL_DESCRIPTION } from "../src/extensions/tabs.ts"
import {
  TABS_REQUEST_EVENT,
  WindowTabs,
  type TabsChange,
} from "../src/services/window-tabs.ts"

type Sent = {
  id: string
  agentId: string
  contextId?: string
  changes?: TabsChange[]
}

/** Pages by context ID: how long ago the user used each, or null for never. */
function setup(
  pages: Record<string, number | null>,
  answer: (page: string) => { text: string } | { error: string } | undefined,
  connected = Object.keys(pages).length
) {
  const sent: Sent[] = []
  const tabs: WindowTabs = new WindowTabs({
    pages: () => connected,
    waits: { first: 40, others: 20, answer: 40 },
    events: {
      push: (payload, target) => {
        assert.equal(payload.type, TABS_REQUEST_EVENT)
        const event = {
          ...payload,
          ...(target?.contextId ? { contextId: target.contextId } : {}),
        } as unknown as Sent
        sent.push(event)
        queueMicrotask(() => {
          for (const [contextId, idleMs] of Object.entries(pages)) {
            if (event.contextId && event.contextId !== contextId) continue
            const reply = event.changes ? answer(contextId) : { idleMs }
            if (reply) tabs.reply({ id: event.id, contextId, ...reply })
          }
        })
      },
    },
  })
  return { sent, tabs }
}

const CHANGES: TabsChange[] = [{ action: "open", tab: "github" }]

void test("the page that the user used last gets the changes", async () => {
  const { sent, tabs } = setup(
    { old: 9000, unused: null, last: 20 },
    (page) => ({
      text: `layout of ${page}`,
    })
  )
  assert.equal(await tabs.run("s1", CHANGES), "layout of last")
  assert.equal(sent.length, 2)
  assert.equal(sent[0]!.changes, undefined)
  assert.deepEqual(sent[1], {
    type: TABS_REQUEST_EVENT,
    id: sent[0]!.id,
    agentId: "s1",
    contextId: "last",
    changes: CHANGES,
  })
  // Nothing waits any more.
  assert.equal(
    tabs.reply({ id: sent[0]!.id, contextId: "last", text: "late" }),
    false
  )
})

void test("a page that does not answer does not stop another", async () => {
  const { tabs } = setup({ one: null }, () => ({ text: "ok" }), 3)
  assert.equal(await tabs.run("s1", []), "ok")
})

void test("the tool says why nothing changed", async () => {
  await assert.rejects(
    setup({}, () => undefined).tabs.run("s1", CHANGES),
    /does not have this conversation open/
  )
  await assert.rejects(
    setup({}, () => undefined, 1).tabs.run("s1", CHANGES),
    /did not answer\. .*reload/
  )
  await assert.rejects(
    setup({ one: 1 }, () => ({ error: "not possible" })).tabs.run(
      "s1",
      CHANGES
    ),
    /^Error: not possible$/
  )
  await assert.rejects(
    setup({ one: 1 }, () => undefined).tabs.run("s1", CHANGES),
    /did not answer in time/
  )
})

void test("an abort ends the wait", async () => {
  const stop = new AbortController()
  const { tabs } = setup({ one: 1 }, () => {
    stop.abort(new Error("stopped"))
    return undefined
  })
  await assert.rejects(tabs.run("s1", CHANGES, stop.signal), /stopped/)
})

void test("the tabs tool is deferred, and only for what the user asks", () => {
  assert.ok(DEFERRED_TOOLS.includes("tabs"))
  const line = summaryOf({ name: "tabs", description: "" })
  assert.ok(line.split(/\s+/).length <= 15, line)
  assert.match(TABS_TOOL_DESCRIPTION, /only when the user asks/)
})
