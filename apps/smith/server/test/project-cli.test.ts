/**
 * `smith project …` and `smith open`, end to end, against a Smith server on
 * a free port with its own data directory. No model runs.
 */
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdir, readFile, realpath } from "node:fs/promises"
import { join, resolve } from "node:path"
import { test } from "node:test"

import { looksLikeAgentId } from "../src/control/project-cli.ts"
import { tempDir } from "./support.ts"

const SCRIPT = resolve("dist/smith-server.mjs")

async function startSmith(data: string) {
  const agentDir = join(data, "agent")
  await mkdir(agentDir, { recursive: true })
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
  }
  delete env.SMITH_URL
  const child = spawn(
    process.execPath,
    [SCRIPT, "serve", "--port", "0", "--data-dir", data, "--web-dir", "none"],
    { env, stdio: ["ignore", "pipe", "pipe"] }
  )
  let log = ""
  child.stdout.on("data", (chunk) => (log += chunk.toString()))
  child.stderr.on("data", (chunk) => (log += chunk.toString()))
  const exited = new Promise<void>((done) => child.once("exit", () => done()))
  let port: number | undefined
  for (let i = 0; i < 150 && !port; i++) {
    try {
      port = JSON.parse(await readFile(join(data, "server.json"), "utf8")).port
    } catch {
      if (child.exitCode !== null) throw new Error(log)
      await new Promise((done) => setTimeout(done, 100))
    }
  }
  assert.ok(port, log)
  assert.ok(![3141, 3142, 3149, 3150].includes(port))
  return {
    url: `http://127.0.0.1:${port}`,
    env,
    async stop() {
      child.kill("SIGTERM")
      await exited
    },
  }
}

function cli(
  data: string,
  env: NodeJS.ProcessEnv,
  cwd: string,
  args: string[]
) {
  return new Promise<{ code: number; stdout: string; stderr: string }>(
    (done) => {
      const child = spawn(
        process.execPath,
        [SCRIPT, ...args, "--data-dir", data],
        { env, cwd, stdio: ["ignore", "pipe", "pipe"] }
      )
      let stdout = ""
      let stderr = ""
      child.stdout.on("data", (chunk) => (stdout += chunk.toString()))
      child.stderr.on("data", (chunk) => (stderr += chunk.toString()))
      child.once("exit", (code) => done({ code: code ?? -1, stdout, stderr }))
    }
  )
}

/** The hub's window stream, as an open page reads it. */
async function windowStream(url: string) {
  const controller = new AbortController()
  const response = await fetch(`${url}/api/machines/events`, {
    signal: controller.signal,
  })
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  const events: Array<Record<string, unknown>> = []
  let waiter: (() => void) | undefined
  const pump = (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        buffer += decoder.decode(value, { stream: true })
        let end: number
        while ((end = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, end)
          buffer = buffer.slice(end + 2)
          const data = block
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim())
            .join("\n")
          if (data) events.push(JSON.parse(data) as Record<string, unknown>)
          waiter?.()
        }
      }
    } catch {
      // Closed.
    }
  })()
  // The first snapshot shows that the stream is open.
  while (events.length === 0) await new Promise<void>((done) => (waiter = done))
  return {
    events,
    async next(type: string) {
      for (;;) {
        const found = events.find((event) => event.type === type)
        if (found) return found
        await new Promise<void>((done) => (waiter = done))
      }
    },
    async close() {
      controller.abort()
      await pump
    },
  }
}

void test("an agent ID and a path are told apart", () => {
  assert.ok(looksLikeAgentId("s12"))
  assert.ok(looksLikeAgentId("workbox:s3"))
  assert.ok(looksLikeAgentId("smith:s3"))
  assert.ok(!looksLikeAgentId("/home/me/s12"))
  assert.ok(!looksLikeAgentId("smith"))
})

void test("smith project and smith open manage the sidebar of a running Smith", async () => {
  const data = await tempDir("smith-project-cli-")
  const root = await tempDir("smith-project-cli-folders-")
  for (const name of ["alpha", "beta", "gamma"])
    await mkdir(join(root, name), { recursive: true })
  // The shell's directory is the real path (/private/var on macOS).
  const realRoot = await realpath(root)
  const smith = await startSmith(data)
  const run = (...args: string[]) => cli(data, smith.env, root, args)
  try {
    const help = await run("project", "--help")
    assert.equal(help.code, 0)
    assert.match(help.stdout, /smith open AGENT\|PATH/)

    let result = await run("project", "list")
    assert.equal(result.code, 0, result.stderr)
    assert.match(result.stdout, /The sidebar has no projects/)

    result = await run("project", "add", join(root, "alpha"))
    assert.equal(result.code, 0, result.stderr)
    assert.match(result.stdout, /Added alpha/)
    // A relative path is from the shell's directory.
    result = await run("project", "add", "beta", "--top")
    assert.equal(result.code, 0, result.stderr)
    result = await run("project", "add", "gamma", "--to", "2")
    assert.equal(result.code, 0, result.stderr)
    // The same folder by its real path, from the shell's directory.
    result = await run("project", "add", "./alpha")
    assert.equal(result.code, 0, result.stderr)
    assert.match(result.stdout, /in the sidebar already/)

    result = await run("project", "add", "missing")
    assert.equal(result.code, 1)
    assert.match(result.stderr, /No folder at .*missing/)

    result = await run("project", "move", "alpha", "--top")
    assert.equal(result.code, 0, result.stderr)
    assert.match(result.stdout, /alpha is at place 1 of 3/)
    result = await run("project", "move", "beta", "--after", "alpha")
    assert.equal(result.code, 0, result.stderr)
    result = await run("project", "move", "beta")
    assert.equal(result.code, 1)
    assert.match(result.stderr, /move needs a place/)

    result = await run("project", "collapse", "gamma")
    assert.equal(result.code, 0, result.stderr)
    result = await run("project", "list", "--json")
    assert.equal(result.code, 0, result.stderr)
    const list = JSON.parse(result.stdout) as {
      projects: Array<{ label: string; collapsed: boolean; path: string }>
    }
    assert.deepEqual(
      list.projects.map((project) => [project.label, project.collapsed]),
      [
        ["alpha", false],
        ["beta", false],
        ["gamma", true],
      ]
    )
    assert.equal(list.projects[0]!.path, join(root, "alpha"))
    result = await run("project", "expand", "gamma")
    assert.equal(result.code, 0, result.stderr)

    result = await run("project", "remove", "alpha")
    assert.equal(result.code, 0, result.stderr)
    assert.match(result.stdout, /Removed .*alpha from the sidebar/)
    const state = (await (
      await fetch(`${smith.url}/api/sidebar-state`)
    ).json()) as { projects: string[]; collapsedProjects: object }
    assert.deepEqual(state.projects, [
      join(realRoot, "beta"),
      join(realRoot, "gamma"),
    ])
    assert.deepEqual(state.collapsedProjects, {})

    // Without an open page, nothing shows.
    result = await run("open", "beta")
    assert.equal(result.code, 0, result.stderr)
    assert.match(result.stdout, /No Smith page is open/)

    const page = await windowStream(smith.url)
    try {
      result = await run("open", "beta")
      assert.equal(result.code, 0, result.stderr)
      assert.match(
        result.stdout,
        /Showed project .*beta in 1 open Smith page\./
      )
      const shown = await page.next("ui_show")
      assert.equal(shown.machineId, "local")
      assert.equal(shown.project, join(realRoot, "beta"))
      assert.equal(shown.agentId, undefined)
    } finally {
      await page.close()
    }

    result = await run("open", "s999")
    assert.equal(result.code, 1)
    assert.match(result.stderr, /Unknown agent: s999/)
    result = await run("open", "alpha")
    assert.equal(result.code, 1)
    assert.match(result.stderr, /alpha is not in the sidebar/)

    result = await run("project", "list", "--machine", "nowhere")
    assert.equal(result.code, 1)
    assert.match(result.stderr, /Unknown machine: nowhere/)
  } finally {
    await smith.stop()
  }
})
