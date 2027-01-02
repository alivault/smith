import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import { test } from "node:test"

import { createRegistry, type Registry } from "@earendil-works/pi-durable"

import { SmithPluginHost } from "../src/plugins/host.ts"
import { discoverExternalPlugins } from "../src/plugins/external/installed.ts"
import {
  ctx,
  lastToolResult,
  openHarness,
  tempDir,
  TEST_MODEL,
  type Script,
} from "./support.ts"

void test("an external plugin runs in a restricted worker with only its own capabilities", async () => {
  const dataDir = await tempDir("smith-external-plugin-")
  const server = createServer((_request, response) => {
    response.writeHead(200)
    response.end("reachable")
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  assert.ok(address && typeof address === "object")
  const url = `http://127.0.0.1:${address.port}/`
  const plugin = join(dataDir, "plugins", "external")
  await mkdir(plugin, { recursive: true })
  await writeFile(
    join(plugin, "plugin.json"),
    JSON.stringify({
      id: "external",
      title: "External",
      version: "1.0.0",
      apiVersion: 1,
      entry: "index.mjs",
      configuration: [
        {
          key: "prefix",
          title: "Prefix",
          type: "string",
          default: "",
        },
      ],
    })
  )
  await writeFile(
    join(plugin, "index.mjs"),
    [
      'import { readFileSync, writeFileSync } from "node:fs"',
      'import { execFileSync } from "node:child_process"',
      'import { setPriority } from "node:os"',
      'import { join } from "node:path"',
      "const blocked = (run) => {",
      "  try { return run() } catch (error) { return error?.code || error?.message || String(error) }",
      "}",
      "export default {",
      "  tools: [{",
      '    name: "external_echo",',
      '    description: "Echo through the external plugin.",',
      '    parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },',
      "    async execute(args, context) {",
      '      return { text: `${context.config.prefix ?? ""}${args.text}:${context.cwd}`, details: { plugin: "external" } }',
      "    },",
      "  }],",
      "  commands: [",
      "    {",
      '      name: "read",',
      "      readOnly: true,",
      "      async run(input, context) {",
      '        return { ok: true, echo: input.body.value ?? null, prefix: context.config.prefix ?? "", conversationId: input.conversationId }',
      "      },",
      "    },",
      "    {",
      '      name: "probe",',
      "      async run(_input, context) {",
      "        const checks = []",
      '        checks.push("read:" + blocked(() => { readFileSync("/etc/hosts", "utf8"); return "allowed" }))',
      `        checks.push(await fetch(${JSON.stringify(url)}).then((response) => "net:" + response.status).catch((error) => "net:" + (error?.cause?.code || error?.code || "failed")))`,
      '        checks.push("child:" + blocked(() => { execFileSync("echo", ["hi"]); return "allowed" }))',
      '        checks.push("debugger:" + blocked(() => { process._debugProcess(process.ppid); return "allowed" }))',
      '        checks.push("priority:" + blocked(() => { setPriority(process.ppid, 0); return "allowed" }))',
      '        checks.push("kill:" + blocked(() => { process.kill(process.ppid, 0); return "allowed" }))',
      '        const file = join(context.dataDir, "probe.txt")',
      '        writeFileSync(file, "ok")',
      '        checks.push("data:" + readFileSync(file, "utf8"))',
      "        return { checks }",
      "      },",
      "    },",
      "  ],",
      "}",
    ].join("\n")
  )
  const future = join(dataDir, "plugins", "future")
  await mkdir(future, { recursive: true })
  await writeFile(
    join(future, "plugin.json"),
    JSON.stringify({
      id: "future",
      title: "Future",
      version: "1.0.0",
      apiVersion: 2,
      entry: "index.mjs",
    })
  )

  const { plugins: installed, broken } = await discoverExternalPlugins(dataDir)
  assert.deepEqual(
    broken.map(({ folder }) => folder),
    ["future"]
  )
  assert.deepEqual(
    installed
      .filter((entry) => entry.source === "external")
      .map((entry) => entry.manifest.id),
    ["external"]
  )
  assert.ok(!existsSync(join(dataDir, "plugin-data", "external")))

  const registry: Registry = createRegistry()
  let seen = ""
  const script: Script = (messages) => {
    if (lastToolResult(messages)) {
      seen = lastToolResult(messages)!
      return { text: "done" }
    }
    return {
      tools: [{ name: "external_echo", arguments: { text: "hello" } }],
    }
  }
  const harness = await openHarness(
    join(dataDir, "db.sqlite"),
    [],
    script,
    dataDir,
    undefined,
    registry
  )
  const plugins = new SmithPluginHost({
    harness,
    registry,
    settings: () => ({ pluginConfig: { external: { prefix: "!" } } }),
    dataDir,
  })
  try {
    const pluginEntry = installed.find(
      (entry) => entry.manifest.id === "external"
    )!
    await plugins.load([pluginEntry.plugin])
    await plugins.start()
    assert.deepEqual(plugins.features(), ["external"])

    const conversation = await harness.createConversation(
      {
        ownership: { kind: "ownerless" },
        agent: { model: TEST_MODEL, cwd: dataDir },
      },
      ctx
    )
    await (
      await conversation.submit({ type: "input", content: "go" }, ctx)
    ).wait(ctx)
    assert.match(seen, /^!hello:/)

    const read = await plugins.run("external", "read", {
      agentId: "test-agent",
      conversationId: conversation.id,
      body: { value: "value" },
    })
    assert.deepEqual(read, {
      ok: true,
      echo: "value",
      prefix: "!",
      conversationId: String(conversation.id),
    })
    assert.equal(plugins.canRead("external", "read"), true)
    assert.equal(plugins.canRead("external", "probe"), false)

    const probe = (await plugins.run("external", "probe", {
      agentId: "test-agent",
      conversationId: conversation.id,
      body: {},
    })) as { checks: string[] }
    for (const name of ["read", "child", "debugger", "priority", "kill"])
      assert.ok(
        probe.checks.includes(`${name}:ERR_ACCESS_DENIED`),
        `${name} is open: ${probe.checks.join(", ")}`
      )
    assert.ok(
      probe.checks.some(
        (check) => check.startsWith("net:") && check !== "net:200"
      )
    )
    assert.ok(probe.checks.includes("data:ok"))
    assert.equal(
      await readFile(
        join(dataDir, "plugin-data", "external", "probe.txt"),
        "utf8"
      ),
      "ok"
    )
  } finally {
    await plugins.close()
    await harness.close(ctx)
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
