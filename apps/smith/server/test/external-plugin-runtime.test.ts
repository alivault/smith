import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"

import { tempDir } from "./support.ts"

void test("the server discovers an enabled external plugin and its configuration", async () => {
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
      plugins: Array<{
        id: string
        source: string
        enabled: boolean
        active: boolean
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
