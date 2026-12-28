import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"

import { tempDir } from "./support.ts"

type Payload = Record<string, unknown> & { type?: string }

void test("the default model goes to Pi's settings, new agents and open drafts", async () => {
  const data = await tempDir("smith-default-model-")
  const agentDir = join(data, "agent")
  await mkdir(agentDir, { recursive: true })
  const model = (id: string) => ({
    id,
    name: id.toUpperCase(),
    reasoning: true,
  })
  await writeFile(
    join(agentDir, "models.json"),
    JSON.stringify({
      providers: {
        fake: {
          baseUrl: "http://127.0.0.1:9/v1",
          api: "openai-completions",
          apiKey: "test",
          models: [model("one"), model("two")],
        },
      },
    })
  )
  const settingsFile = join(agentDir, "settings.json")
  await writeFile(
    settingsFile,
    JSON.stringify({
      defaultProvider: "fake",
      defaultModel: "one",
      defaultThinkingLevel: "low",
      theme: "dark",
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
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
      stdio: ["ignore", "pipe", "pipe"],
    }
  )
  let log = ""
  child.stdout.on("data", (chunk) => (log += String(chunk)))
  child.stderr.on("data", (chunk) => (log += String(chunk)))
  const exited = new Promise<void>((done) => child.once("exit", () => done()))
  const events = new AbortController()
  try {
    let port: number | undefined
    for (let i = 0; i < 150 && !port; i++) {
      try {
        port = JSON.parse(
          await readFile(join(data, "server.json"), "utf8")
        ).port
      } catch {
        if (child.exitCode !== null) throw new Error(log)
        await sleep(100)
      }
    }
    assert.ok(port, log)
    const url = `http://127.0.0.1:${port}`
    const settings = async (change?: unknown) => {
      const response = await fetch(
        `${url}/api/settings/agent`,
        change
          ? {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(change),
            }
          : {}
      )
      return {
        status: response.status,
        body: (await response.json()) as Payload,
      }
    }
    const first = await settings()
    assert.deepEqual(first.body.defaultModel, {
      provider: "fake",
      modelId: "one",
    })
    assert.equal(first.body.defaultThinkingLevel, "low")

    // A page with a new agent that has no model of its own yet.
    const syncs: Payload[] = []
    const stream = await fetch(
      `${url}/events?context=page&agentKey=${encodeURIComponent(`draft:${data}`)}`,
      { signal: events.signal }
    )
    void (async () => {
      const decoder = new TextDecoder()
      let buffer = ""
      for await (const chunk of stream.body!) {
        buffer += decoder.decode(chunk as Uint8Array, { stream: true })
        let end
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const line = buffer
            .slice(0, end)
            .split("\n")
            .find((part) => part.startsWith("data:"))
          buffer = buffer.slice(end + 2)
          if (!line) continue
          const payload = JSON.parse(line.slice(5)) as Payload
          if (payload.type === "state_sync") syncs.push(payload)
        }
      }
    })().catch(() => {})
    const until = async (found: (sync: Payload) => boolean) => {
      for (let i = 0; i < 100; i++) {
        if (syncs.some(found)) return
        await sleep(50)
      }
      assert.fail(`no such state: ${JSON.stringify(syncs)}`)
    }
    const shows = (id: string, level: string) => (sync: Payload) =>
      (sync.model as { id?: string } | undefined)?.id === id &&
      sync.thinkingLevel === level &&
      sync.draft === true
    await until(shows("one", "low"))

    const saved = await settings({
      defaultModel: { provider: "fake", modelId: "two" },
      defaultThinkingLevel: "high",
    })
    assert.equal(saved.status, 200)
    assert.deepEqual(saved.body.defaultModel, {
      provider: "fake",
      modelId: "two",
    })
    assert.equal(saved.body.defaultThinkingLevel, "high")
    await until(shows("two", "high"))
    // The other settings of Pi stay.
    assert.deepEqual(JSON.parse(await readFile(settingsFile, "utf8")), {
      defaultProvider: "fake",
      defaultModel: "two",
      defaultThinkingLevel: "high",
      theme: "dark",
    })

    for (const change of [
      { defaultModel: { provider: "fake", modelId: "three" } },
      { defaultModel: null },
      { defaultThinkingLevel: "a lot" },
    ])
      assert.equal((await settings(change)).status, 400)
    assert.deepEqual((await settings()).body.defaultModel, {
      provider: "fake",
      modelId: "two",
    })
  } finally {
    events.abort()
    child.kill("SIGTERM")
    await exited
  }
})
