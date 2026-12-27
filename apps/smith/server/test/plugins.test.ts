import assert from "node:assert/strict"
import { join } from "node:path"
import { test } from "node:test"

import {
  createRegistry,
  defineExtension,
  defineTool,
} from "@earendil-works/pi-durable"

import { agentFeatures } from "../src/core/agent-features.ts"
import { HostBridge } from "../src/extensions/host.ts"
import { stateProviders } from "../src/extensions/util.ts"
import type { SmithPluginServices } from "../src/plugins/contract.ts"
import { SmithPluginHost } from "../src/plugins/host.ts"
import { enabledPlugins, smithPlugins } from "../src/plugins/index.ts"
import { browserPlugin } from "../src/plugins/builtin/browser.ts"
import { jobsPlugin } from "../src/plugins/builtin/jobs/plugin.ts"
import { mcpPlugin, type McpPluginService } from "../src/plugins/builtin/mcp.ts"
import { TodoDoc, todoPlugin } from "../src/plugins/builtin/todo.ts"
import { timersPlugin } from "../src/plugins/builtin/time/plugin.ts"
import {
  matchesConfigPattern,
  validateConfigFields,
} from "../src/plugins/manifest.ts"
import { ctx, openHarness, tempDir, TEST_MODEL } from "./support.ts"

void test("Todo is a plugin: it owns its command, state, and teardown", async () => {
  const dir = await tempDir()
  const harness = await openHarness(
    join(dir, "db.sqlite"),
    [],
    () => ({ text: "ok" }),
    dir
  )
  const plugins = new SmithPluginHost({
    harness,
    registry: createRegistry(),
    settings: () => ({ scratchSpillKb: 0 }),
    dataDir: dir,
  })
  try {
    await plugins.load([todoPlugin])

    assert.deepEqual(plugins.features(), ["todo"])
    assert.equal(plugins.hasCommand("todo", "change"), true)
    assert.ok(stateProviders().some((provider) => provider.key === "todo"))

    const conversation = await harness.createConversation(
      { ownership: { kind: "ownerless" }, agent: { model: TEST_MODEL } },
      ctx
    )
    const result = (await plugins.run("todo", "change", {
      agentId: "test-agent",
      conversationId: conversation.id,
      body: { op: "add", text: "Ship the plugin" },
    })) as { ok: true; items: Array<{ text: string; status: string }> }
    assert.equal(result.ok, true)
    assert.deepEqual(
      result.items.map((item) => [item.text, item.status]),
      [["Ship the plugin", "pending"]]
    )

    const state = await harness.snapshot(TodoDoc, conversation.id, ctx)
    assert.equal(state?.items[0]?.text, "Ship the plugin")
  } finally {
    await plugins.close()
    await harness.close(ctx)
  }

  assert.equal(plugins.hasCommand("todo", "change"), false)
  assert.ok(!stateProviders().some((provider) => provider.key === "todo"))
})

void test("the host can leave a plugin disabled", () => {
  assert.deepEqual(
    enabledPlugins(["todo"]).map((plugin) => plugin.manifest.id),
    smithPlugins
      .map((plugin) => plugin.manifest.id)
      .filter((id) => id !== "todo")
  )
})

void test("a plugin reads its own configuration from the host", async () => {
  const dir = await tempDir()
  const harness = await openHarness(
    join(dir, "db.sqlite"),
    [],
    () => ({ text: "ok" }),
    dir
  )
  let seen: Readonly<Record<string, unknown>> = {}
  const plugins = new SmithPluginHost({
    harness,
    registry: createRegistry(),
    settings: () => ({
      pluginConfig: {
        demo: { greeting: "hello" },
        other: { greeting: "not mine" },
      },
    }),
    dataDir: dir,
  })
  try {
    await plugins.load([
      {
        manifest: { id: "demo", title: "Demo", version: "1.0.0" },
        contribute({ services }) {
          seen = services.config.get()
        },
      },
    ])
    assert.deepEqual(seen, { greeting: "hello" })
  } finally {
    await plugins.close()
    await harness.close(ctx)
  }
})

void test("a plugin can refuse disabling while it owns work", async () => {
  const dir = await tempDir()
  const harness = await openHarness(
    join(dir, "db.sqlite"),
    [],
    () => ({ text: "ok" }),
    dir
  )
  let disabledPlugins: string[] = []
  let seen: SmithPluginServices | undefined
  const plugins = new SmithPluginHost({
    harness,
    registry: createRegistry(),
    settings: () => ({ pluginConfig: {}, disabledPlugins }),
    dataDir: dir,
  })
  try {
    await plugins.load([
      {
        manifest: { id: "demo", title: "Demo", version: "1.0.0" },
        contribute(contributions) {
          seen = contributions.services
          contributions.disableRefusal(() => "A demo job runs")
        },
      },
    ])
    assert.equal(plugins.disableRefusal("demo"), "A demo job runs")
    assert.equal(seen?.retiring, false)
    disabledPlugins = ["demo"]
    assert.equal(seen?.retiring, true)
  } finally {
    await plugins.close()
    await harness.close(ctx)
  }
  assert.equal(plugins.disableRefusal("demo"), undefined)
})

void test("a plugin can replace its extension when its tools change", async () => {
  const dir = await tempDir()
  const harness = await openHarness(
    join(dir, "db.sqlite"),
    [],
    () => ({ text: "ok" }),
    dir
  )
  const registry = createRegistry()
  const tool = (name: string) =>
    defineTool({
      name,
      description: name,
      parameters: {},
      execute: async () => ({ output: [] }),
    })
  const first = defineExtension({ name: "dynamic", tools: [tool("one")] })
  const second = defineExtension({ name: "dynamic", tools: [tool("two")] })
  const plugins = new SmithPluginHost({
    harness,
    registry,
    settings: () => ({}),
    dataDir: dir,
  })
  try {
    await plugins.load([
      {
        manifest: { id: "dynamic", title: "Dynamic", version: "1.0.0" },
        contribute(contributions) {
          contributions.extension(first)
          contributions.start(() => {
            contributions.replaceExtension(second)
          })
        },
      },
    ])
    assert.deepEqual(
      registry
        .snapshot()
        .tools()
        .map(({ tool }) => tool.name),
      ["one"]
    )
    await plugins.start()
    assert.deepEqual(
      registry
        .snapshot()
        .tools()
        .map(({ tool }) => tool.name),
      ["two"]
    )
    assert.equal(registry.snapshot().installed().length, 1)
  } finally {
    await plugins.close()
    await harness.close(ctx)
  }
  assert.equal(registry.snapshot().installed().length, 0)
})

void test("plugin text configuration can require a whole-value pattern", () => {
  const field = {
    key: "size",
    title: "Size",
    type: "string" as const,
    default: "",
    pattern: "(?:|[0-9]+[KMGT]?)",
  }
  assert.doesNotThrow(() => validateConfigFields([field]))
  assert.equal(matchesConfigPattern(field.pattern, "4G"), true)
  assert.equal(matchesConfigPattern(field.pattern, ""), true)
  assert.equal(matchesConfigPattern(field.pattern, "4GB"), false)
  assert.throws(
    () => validateConfigFields([{ ...field, pattern: "[" }]),
    /invalid pattern/
  )
  assert.throws(
    () => validateConfigFields([{ ...field, default: "4GB" }]),
    /does not match its pattern/
  )
})

void test("the timers plugin declares its tools, state, and cancel command", async () => {
  const dir = await tempDir()
  const harness = await openHarness(
    join(dir, "db.sqlite"),
    [],
    () => ({ text: "ok" }),
    dir
  )
  const registry = createRegistry()
  const plugins = new SmithPluginHost({
    harness,
    registry,
    settings: () => ({}),
    dataDir: dir,
  })
  try {
    await plugins.load([timersPlugin])
    assert.deepEqual(plugins.features(), ["timers"])
    assert.equal(plugins.hasCommand("timers", "cancel"), true)
    assert.ok(stateProviders().some((provider) => provider.key === "timers"))
    assert.deepEqual(
      registry
        .snapshot()
        .tools()
        .filter(({ tool }) => tool.deferred)
        .map(({ tool }) => tool.name),
      ["schedule", "watch"]
    )
  } finally {
    await plugins.close()
    await harness.close(ctx)
  }
})

void test("the jobs plugin owns its tools, state, feature, and runner service", async () => {
  const dir = await tempDir()
  const harness = await openHarness(
    join(dir, "db.sqlite"),
    [],
    () => ({ text: "ok" }),
    dir
  )
  const pluginHost = new SmithPluginHost({
    harness,
    registry: createRegistry(),
    settings: () => ({}),
    dataDir: dir,
    host: new HostBridge(),
  })
  try {
    await pluginHost.load([jobsPlugin])
    assert.deepEqual(pluginHost.features(), ["jobs", "background-jobs"])
    assert.equal(pluginHost.hasCommand("jobs", "stop"), true)
    assert.equal(pluginHost.canRead("jobs", "log"), true)
    assert.ok(stateProviders().some((provider) => provider.key === "jobs"))
    assert.ok(agentFeatures().some((feature) => feature.id === "jobs:jobs"))
    assert.ok(pluginHost.service("jobs"))
  } finally {
    await pluginHost.close()
    await harness.close(ctx)
  }
  assert.equal(pluginHost.service("jobs"), undefined)
  assert.ok(!stateProviders().some((provider) => provider.key === "jobs"))
  assert.ok(!agentFeatures().some((feature) => feature.id === "jobs:jobs"))
})

void test("the mcp plugin owns its tools, features, and service", async () => {
  const dir = await tempDir()
  const harness = await openHarness(
    join(dir, "db.sqlite"),
    [],
    () => ({ text: "ok" }),
    dir
  )
  const pluginHost = new SmithPluginHost({
    harness,
    registry: createRegistry(),
    settings: () => ({}),
    dataDir: dir,
    agentDir: dir,
  })
  try {
    await pluginHost.load([mcpPlugin])
    await pluginHost.start()
    assert.deepEqual(pluginHost.features(), ["mcp", "mcp-oauth"])
    assert.ok(pluginHost.service<McpPluginService>("mcp"))
  } finally {
    await pluginHost.close()
    await harness.close(ctx)
  }
  assert.equal(pluginHost.service("mcp"), undefined)
})

void test("web access is one of Smith's plugins", () => {
  const plugin = smithPlugins.find(
    (entry) => entry.manifest.id === "web-access"
  )
  assert.equal(plugin?.manifest.title, "Web access")
  assert.deepEqual(
    enabledPlugins(["web-access"]).map((entry) => entry.manifest.id),
    smithPlugins
      .map((entry) => entry.manifest.id)
      .filter((id) => id !== "web-access")
  )
})

void test("the browser plugin owns its deferred tool and state", async () => {
  const dir = await tempDir()
  const harness = await openHarness(
    join(dir, "db.sqlite"),
    [],
    () => ({ text: "ok" }),
    dir
  )
  const registry = createRegistry()
  const plugins = new SmithPluginHost({
    harness,
    registry,
    settings: () => ({}),
    dataDir: dir,
  })
  try {
    await plugins.load([browserPlugin])
    assert.deepEqual(plugins.features(), ["browser"])
    assert.ok(stateProviders().some((provider) => provider.key === "browser"))
    const browser = registry
      .snapshot()
      .tools()
      .find(({ tool }) => tool.name === "browser")
    assert.equal(browser?.tool.deferred, true)
  } finally {
    await plugins.close()
    await harness.close(ctx)
  }
})
