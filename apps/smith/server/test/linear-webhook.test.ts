/**
 * Linear agent sessions end to end: a Smith server with a fake model (it
 * never calls a real model), a fake Linear, and signed webhooks to the
 * webhook listener. It checks the activities that reach Linear, the
 * answers to the agent's question, the stop signal, the listener's checks,
 * and that the session map survives a restart.
 */
import assert from "node:assert/strict"
import { execFileSync, spawn } from "node:child_process"
import { readFile } from "node:fs/promises"
import { createServer } from "node:net"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { test } from "node:test"

import {
  agentSessionEvent,
  postWebhook,
  startFakeLinear,
  type FakeLinear,
  type Mutation,
} from "./fixtures/fake-linear.ts"
import {
  FAKE_PR_URL,
  startFakeModel,
  writeFakeModelConfig,
} from "./fixtures/fake-model.ts"
import { tempDir } from "./support.ts"

const SECRET = "whsec-test"

async function freePort() {
  const server = createServer()
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const port = (server.address() as AddressInfo).port
  await new Promise<void>((done) => server.close(() => done()))
  return port
}

async function startSmith(data: string, env: NodeJS.ProcessEnv) {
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
    { env, stdio: ["ignore", "pipe", "pipe"] }
  )
  let log = ""
  child.stdout.on("data", (chunk) => (log += chunk.toString()))
  child.stderr.on("data", (chunk) => (log += chunk.toString()))
  const exited = new Promise<void>((done) => child.once("exit", () => done()))
  let port: number | undefined
  for (let i = 0; i < 150 && !port; i++) {
    try {
      const state = JSON.parse(
        await readFile(join(data, "server.json"), "utf8")
      )
      if (state.pid === child.pid) port = state.port
    } catch {
      // Not yet.
    }
    if (!port) {
      if (child.exitCode !== null) throw new Error(log)
      await new Promise((done) => setTimeout(done, 100))
    }
  }
  assert.ok(port, log)
  return {
    url: `http://127.0.0.1:${port}`,
    log: () => log,
    async stop() {
      child.kill("SIGTERM")
      await exited
    },
  }
}

const activity = (type: string, body?: RegExp) => (mutation: Mutation) => {
  if (mutation.operation !== "SmithActivity") return false
  const content = (
    mutation.variables.input as { content: { type: string; body?: string } }
  ).content
  return content.type === type && (!body || body.test(content.body ?? ""))
}

const sessionOf = (mutation: Mutation) =>
  (mutation.variables.input as { agentSessionId?: string } | undefined)
    ?.agentSessionId ?? (mutation.variables.id as string)

void test("Linear agent sessions drive Smith agents through the webhook", async () => {
  const data = await tempDir("smith-linear-e2e-")
  const project = await tempDir("smith-linear-repo-")
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: project })
  execFileSync(
    "git",
    [
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@t",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "init",
    ],
    { cwd: project }
  )
  const model = await startFakeModel()
  const fake: FakeLinear = await startFakeLinear()
  const agentDir = join(data, "agent")
  await writeFakeModelConfig(agentDir, model.port)
  const webhookPort = await freePort()
  const env = {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    SMITH_LINEAR_API_URL: fake.url,
    SMITH_LINEAR_APP_URL: fake.url,
  }
  let smith = await startSmith(data, env)
  const webhook = `http://127.0.0.1:${webhookPort}/linear/webhook`
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`${smith.url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
    const json = (await response.json()) as Record<string, unknown>
    assert.equal(response.status, 200, JSON.stringify(json))
    return json
  }
  try {
    // Set up and connect, as Settings → Linear does.
    await post("/api/linear/settings", {
      clientId: "client-1",
      clientSecret: "secret-1",
      webhookSecret: SECRET,
      webhookPort,
    })
    const { url } = (await post("/api/linear/connect", {})) as { url: string }
    const redirect = (await fetch(url, { redirect: "manual" })).headers.get(
      "location"
    )!
    const callback = await fetch(redirect)
    assert.equal(callback.status, 200, await callback.text())
    await post("/api/linear/mappings", {
      mappings: [
        {
          kind: "team",
          id: "team-eng",
          name: "ENG",
          machineId: "local",
          cwd: project,
        },
      ],
    })
    const status = (await (
      await fetch(`${smith.url}/api/linear/status`)
    ).json()) as {
      webhook: { listener?: { listening: boolean } }
    }
    assert.equal(status.webhook.listener?.listening, true)

    // The listener answers only signed, fresh POSTs to its one path.
    const issue = fake.issues.find((item) => item.identifier === "ENG-15")!
    issue.description = "ASK which retry count. Then open a PR."
    const created = agentSessionEvent({
      action: "created",
      sessionId: "session-a",
      issue,
    })
    assert.equal((await fetch(webhook)).status, 405)
    assert.equal(
      (await fetch(`http://127.0.0.1:${webhookPort}/api/linear/status`)).status,
      404
    )
    assert.equal(
      (await postWebhook(webhook, SECRET, created, { signature: "00ff" }))
        .status,
      401
    )
    assert.equal(
      (
        await postWebhook(webhook, SECRET, {
          ...created,
          webhookTimestamp: Date.now() - 120_000,
        })
      ).status,
      401
    )
    assert.equal(fake.mutations.length, 0)

    // created: a thought at once, the agent's URL, its question, and after
    // the reply in Linear, its answer and the pull request.
    const started = Date.now()
    assert.equal((await postWebhook(webhook, SECRET, created)).status, 200)
    await fake.waitFor(activity("thought", /Starting a Smith agent/))
    assert.ok(Date.now() - started < 10_000)
    const urls = await fake.waitFor(
      (m) => m.operation === "SmithSessionUrls" && sessionOf(m) === "session-a"
    )
    assert.match(JSON.stringify(urls.variables), /agent=s\d+/)
    await fake.waitFor(activity("elicitation", /Which retry count/), 30_000)
    assert.equal(
      (
        await postWebhook(
          webhook,
          SECRET,
          agentSessionEvent({
            action: "prompted",
            sessionId: "session-a",
            issue,
            body: "5",
            activityId: "act-a1",
          })
        )
      ).status,
      200
    )
    await fake.waitFor(activity("response", /You answered: .*5/), 30_000)
    await fake.waitFor(
      (m) =>
        m.operation === "SmithSessionUrls" &&
        JSON.stringify(m.variables).includes(FAKE_PR_URL),
      30_000
    )
    // Smith never changes an issue: only activities and session links.
    assert.ok(
      fake.mutations.every((m) =>
        ["SmithActivity", "SmithSessionUrls"].includes(m.operation)
      )
    )

    // No mapping for DES: an elicitation says to set one.
    const design = fake.issues.find((item) => item.identifier === "DES-3")!
    await postWebhook(
      webhook,
      SECRET,
      agentSessionEvent({
        action: "created",
        sessionId: "session-b",
        issue: design,
      })
    )
    await fake.waitFor(
      (m) =>
        activity("elicitation", /Settings → Linear/)(m) &&
        sessionOf(m) === "session-b",
      15_000
    )

    // The stop signal.
    await postWebhook(
      webhook,
      SECRET,
      agentSessionEvent({
        action: "prompted",
        sessionId: "session-a",
        issue,
        body: "",
        signal: "stop",
        activityId: "act-stop",
      })
    )
    await fake.waitFor(activity("response", /^Stopped/), 15_000)

    // The map survives a restart: a reply goes to the same agent.
    const before = JSON.parse(
      await readFile(join(data, "linear-sessions.json"), "utf8")
    ) as { sessions: Record<string, { agentId?: string }> }
    const agentId = before.sessions["session-a"]?.agentId
    assert.ok(agentId)
    await smith.stop()
    smith = await startSmith(data, env)
    // The listener is back after the restart.
    for (let i = 0; i < 50; i++) {
      const status = (await (
        await fetch(`${smith.url}/api/linear/status`)
      ).json()) as {
        webhook: { listener?: { listening: boolean } }
      }
      if (status.webhook.listener?.listening) break
      await new Promise((done) => setTimeout(done, 100))
    }
    await postWebhook(
      webhook,
      SECRET,
      agentSessionEvent({
        action: "prompted",
        sessionId: "session-a",
        issue,
        body: "hello again",
        activityId: "act-a2",
      })
    )
    await fake.waitFor(activity("response", /echo: hello again/), 30_000)
    const after = JSON.parse(
      await readFile(join(data, "linear-sessions.json"), "utf8")
    ) as { sessions: Record<string, { agentId?: string }> }
    assert.equal(after.sessions["session-a"]?.agentId, agentId)
  } catch (error) {
    console.error(smith.log())
    throw error
  } finally {
    await smith.stop()
    await fake.close()
    await model.close()
  }
})
