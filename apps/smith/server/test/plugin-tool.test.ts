import assert from "node:assert/strict"
import { join } from "node:path"
import { test } from "node:test"

import { DEFERRED_TOOLS, summaryOf } from "../src/core/deferred.ts"
import { HostBridge, type HostServices } from "../src/extensions/host.ts"
import { createPluginExtension } from "../src/extensions/plugin.ts"
import {
  lastToolResult,
  openHarness,
  tempDir,
  TEST_MODEL,
  ctx,
} from "./support.ts"

void test("the plugin tool explains the folder and names the errors", async () => {
  assert.ok(DEFERRED_TOOLS.includes("plugin"))
  assert.match(summaryOf({ name: "plugin", description: "" }), /plugins/)
  const dir = await tempDir("smith-plugin-tool-")
  const host = new HostBridge()
  host.bind({
    plugins: {
      dir: "/data/plugins",
      caughtUp: async () => {},
      list: () => ({
        plugins: [
          {
            id: "habits",
            title: "Habits",
            enabled: true,
            pageErrors: ["x is not defined"],
          },
          { id: "notes", title: "Notes", enabled: false, pageErrors: [] },
        ],
        broken: [{ folder: "bad", error: "not JSON" }],
      }),
    },
  } as unknown as HostServices)
  const results: string[] = []
  const harness = await openHarness(
    join(dir, "db.sqlite"),
    [createPluginExtension(host)],
    (messages) => {
      const result = lastToolResult(messages)
      if (result) results.push(result)
      if (results.length === 2) return { text: "done" }
      const action = results.length === 0 ? "guide" : "list"
      return { tools: [{ name: "plugin", arguments: { action } }] }
    },
    dir
  )
  try {
    const conversation = await harness.createConversation(
      {
        ownership: { kind: "ownerless" },
        agent: { model: TEST_MODEL, cwd: dir },
      },
      ctx
    )
    await conversation.submit({ type: "input", content: "go" }, ctx)
    const deadline = Date.now() + 8000
    while (results.length < 2 && Date.now() < deadline)
      await new Promise((done) => setTimeout(done, 20))
    const [guide, list] = results
    assert.match(guide ?? "", /\/data\/plugins\/<id>\//)
    assert.match(guide ?? "", /smith\.run/)
    assert.match(
      list ?? "",
      /habits: Habits, on\n {2}- error of the page: x is not defined/
    )
    assert.match(list ?? "", /notes: Notes, off \(the user turns it on\)/)
    assert.match(list ?? "", /bad: error: not JSON/)
  } finally {
    await harness.close(ctx)
  }
})
