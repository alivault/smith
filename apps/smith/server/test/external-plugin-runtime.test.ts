import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"

import { tempDir } from "./support.ts"

void test("external plugins are opt-in, and a broken one does not stop the server", async () => {
  const data = await tempDir("smith-external-server-")
  const plugin = join(data, "plugins", "external")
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
      "export default {",
      "  commands: [{",
      '    name: "ping",',
      "    readOnly: true,",
      "    async run() {",
      "      return { pong: true }",
      "    },",
      "  }],",
      "}",
    ].join("\n")
  )
  const future = join(data, "plugins", "future")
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
  // Enabled, but they cannot load: a syntax error, and a tool of Smith.
  const broken = {
    syntax: "export default {",
    duplicate:
      'export default { tools: [{ name: "todo", description: "Mine", parameters: { type: "object" }, async execute() { return { text: "" } } }] }',
    off: 'import { writeFileSync } from "node:fs"\nexport default {}',
  }
  for (const [id, code] of Object.entries(broken)) {
    const folder = join(data, "plugins", id)
    await mkdir(folder, { recursive: true })
    await writeFile(
      join(folder, "plugin.json"),
      JSON.stringify({
        id,
        title: id,
        version: "1.0.0",
        apiVersion: 1,
        entry: "index.mjs",
      })
    )
    await writeFile(join(folder, "index.mjs"), code)
  }
  await writeFile(
    join(data, "settings.json"),
    JSON.stringify({
      enabledExternalPlugins: ["duplicate", "external", "syntax"],
    })
  )
  const child = spawn(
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
  child.stdout.on("data", (chunk) => (log += chunk.toString()))
  child.stderr.on("data", (chunk) => (log += chunk.toString()))
  const exited = new Promise<void>((done) => child.once("exit", () => done()))
  try {
    let port: number | undefined
    for (let i = 0; i < 100; i++) {
      try {
        port = JSON.parse(
          await readFile(join(data, "server.json"), "utf8")
        ).port
        break
      } catch {
        // Wait for startup.
      }
      if (child.exitCode !== null) throw new Error(log)
      await new Promise((done) => setTimeout(done, 100))
    }
    assert.ok(port, log)
    const url = `http://127.0.0.1:${port}`
    const catalog = (await (await fetch(`${url}/api/plugins`)).json()) as {
      ok: true
      restartRequired: boolean
      plugins: Array<{
        id: string
        source: string
        enabled: boolean
        active: boolean
        error?: string
        configuration?: Array<{ key: string }>
        config: Record<string, unknown>
      }>
    }
    const external = catalog.plugins.find((entry) => entry.id === "external")
    assert.ok(external)
    assert.equal(external.source, "external")
    assert.equal(external.enabled, true)
    assert.equal(external.active, true)
    assert.deepEqual(
      external.configuration?.map((field) => field.key),
      ["prefix"]
    )
    assert.ok(!catalog.plugins.some((entry) => entry.id === "future"))

    const found = (id: string) =>
      catalog.plugins.find((entry) => entry.id === id)
    assert.equal(found("syntax")?.active, false)
    assert.match(found("syntax")?.error ?? "", /Unexpected end of input/)
    assert.equal(found("duplicate")?.active, false)
    assert.match(found("duplicate")?.error ?? "", /already registered/)
    assert.equal(found("todo")?.active, true)
    assert.equal(found("off")?.enabled, false)
    assert.equal(found("off")?.active, false)
    assert.equal(catalog.restartRequired, false)

    const enable = async (id: string, enabled: boolean) => {
      const response = await fetch(`${url}/api/plugins/${id}/enabled`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ enabled }),
      })
      return (await response.json()) as typeof catalog
    }
    const off = await enable("syntax", false)
    const syntax = off.plugins.find((entry) => entry.id === "syntax")
    assert.equal(syntax?.enabled, false)
    assert.equal(syntax?.error, undefined)
    assert.equal(off.restartRequired, false)
    assert.equal((await enable("off", true)).restartRequired, true)

    const configured = await fetch(`${url}/api/plugins/external/config`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ values: { prefix: "!" } }),
    })
    assert.equal(configured.status, 200)
    const updated = (await configured.json()) as {
      plugins: Array<{ id: string; config: Record<string, unknown> }>
    }
    assert.deepEqual(
      updated.plugins.find((entry) => entry.id === "external")?.config,
      { prefix: "!" }
    )
  } finally {
    child.kill("SIGTERM")
    await exited
  }
})
