/**
 * The label of the hub's own machine (`machines/local-label.ts`): the
 * default from the computer name, a custom label in `hub.json`, the rename
 * route and its event, the MCP `machine` match, and `smith machine rename
 * local`.
 */
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"

import {
  hubFile,
  LocalMachineLabel,
  plainHostname,
  readComputerName,
  readComputerNameSync,
  readCustomLabel,
} from "../src/machines/local-label.ts"
import { tempDir } from "./support.ts"

void test("the default label is the computer name, else the plain hostname", async () => {
  assert.equal(plainHostname("MacBook-Pro-4.local"), "MacBook-Pro-4")
  assert.equal(plainHostname("box.LAN"), "box")
  assert.equal(plainHostname("workbox"), "workbox")
  assert.equal(await readComputerName("linux"), undefined)
  assert.equal(readComputerNameSync("linux"), undefined)
  if (process.platform === "darwin") {
    const name = await readComputerName()
    assert.ok(name, "scutil gives a computer name")
    assert.equal(readComputerNameSync(), name)
  }

  const dir = await tempDir("smith-hub-label-")
  const named = new LocalMachineLabel({
    file: hubFile(dir),
    computerName: "MacBook Pro",
  })
  assert.equal(named.label(), "MacBook Pro")
  assert.equal(named.defaultLabel(), "MacBook Pro")
  assert.equal(named.custom(), undefined)
  const unnamed = new LocalMachineLabel({ file: hubFile(dir) })
  assert.equal(unnamed.label(), plainHostname())
})

void test("a custom label is stored, read after a restart, and resets", async () => {
  const dir = await tempDir("smith-hub-label-")
  const file = hubFile(dir)
  const readName = async () => "MacBook Pro"
  const label = new LocalMachineLabel({
    file,
    computerName: "MacBook Pro",
    readName,
  })
  let changes = 0
  const stop = label.subscribe(() => (changes += 1))

  assert.equal(await label.set("  Studio  "), "Studio")
  assert.equal(label.label(), "Studio")
  assert.equal(readCustomLabel(file), "Studio")
  assert.equal(changes, 1)
  // A long label is cut to 64 characters.
  assert.equal((await label.set("x".repeat(100))).length, 64)
  await label.set("Studio")

  // Another server on the same data directory (a restart).
  const again = new LocalMachineLabel({
    file,
    computerName: "MacBook Pro",
    readName,
  })
  assert.equal(again.label(), "Studio")

  // An empty label, or the default itself, removes the custom label.
  assert.equal(await label.set(""), "MacBook Pro")
  assert.equal(label.custom(), undefined)
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), {})
  await label.set("Studio")
  assert.equal(await label.set("MacBook Pro"), "MacBook Pro")
  assert.equal(label.custom(), undefined)
  stop()
  await label.set("x")
  assert.equal(changes, 6)

  // A bad file has no custom label.
  await writeFile(file, "{")
  assert.equal(readCustomLabel(file), undefined)
})

void test("a new computer name updates the label while the server runs", async () => {
  const dir = await tempDir("smith-hub-label-")
  const file = hubFile(dir)
  let name = "MacBook Pro"
  const label = new LocalMachineLabel({ file, readName: async () => name })
  await label.refresh()
  let changes = 0
  label.subscribe(() => (changes += 1))
  assert.equal(label.label(), "MacBook Pro")

  // No custom label: the label follows the new name, and listeners hear it.
  name = "M1 Max"
  await label.refresh()
  assert.equal(label.label(), "M1 Max")
  assert.equal(changes, 1)
  // The same name again changes nothing.
  await label.refresh()
  assert.equal(changes, 1)

  // With a custom label, a new computer name does not change the label.
  await label.set("Studio")
  assert.equal(changes, 2)
  name = "Mac Studio"
  await label.refresh()
  assert.equal(label.label(), "Studio")
  assert.equal(label.defaultLabel(), "Mac Studio")
  assert.equal(changes, 2)

  // A label equal to the new computer name stores no custom label, also
  // when the name changed since the last check.
  name = "M2 Ultra"
  assert.equal(await label.set("M2 Ultra"), "M2 Ultra")
  assert.equal(label.custom(), undefined)
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), {})
  name = "M3 Ultra"
  await label.refresh()
  assert.equal(label.label(), "M3 Ultra")

  // The check runs on a timer that does not keep the process alive.
  label.watch(10)
  name = "Timer Mac"
  await new Promise((done) => setTimeout(done, 40))
  assert.equal(label.label(), "Timer Mac")
  label.close()
})

async function startSmith(data: string) {
  const agentDir = join(data, "agent")
  await mkdir(agentDir, { recursive: true })
  const env = { ...process.env, PI_CODING_AGENT_DIR: agentDir, SMITH_URL: "" }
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
      ) as { pid?: number; port?: number }
      // After a restart, the file of the last server is there first.
      if (state.pid === child.pid) port = state.port
      else await new Promise((done) => setTimeout(done, 100))
    } catch {
      if (child.exitCode !== null) throw new Error(log)
      await new Promise((done) => setTimeout(done, 100))
    }
  }
  assert.ok(port, log)
  return {
    url: `http://127.0.0.1:${port}`,
    env,
    async stop() {
      child.kill("SIGTERM")
      await exited
    },
  }
}

function cli(data: string, env: NodeJS.ProcessEnv, args: string[]) {
  return new Promise<{ code: number; stdout: string; stderr: string }>(
    (done) => {
      const child = spawn(
        process.execPath,
        ["dist/smith-server.mjs", ...args, "--hub-dir", data],
        { env, stdio: ["ignore", "pipe", "pipe"] }
      )
      let stdout = ""
      let stderr = ""
      child.stdout.on("data", (chunk) => (stdout += chunk.toString()))
      child.stderr.on("data", (chunk) => (stderr += chunk.toString()))
      child.once("exit", (code) => done({ code: code ?? -1, stdout, stderr }))
    }
  )
}

type Machine = { id: string; label: string; defaultLabel?: string }

void test("the hub renames itself through the route and the CLI", async () => {
  const data = await tempDir("smith-hub-label-server-")
  // A disabled SSH machine: it does not connect, but its label is taken.
  await writeFile(
    join(data, "machines.json"),
    JSON.stringify({
      version: 1,
      machines: [
        {
          id: "m_abcd12",
          label: "workbox",
          target: "ali@workbox",
          enabled: false,
        },
      ],
    })
  )
  let smith = await startSmith(data)
  try {
    const machines = async () =>
      (
        (await (await fetch(`${smith.url}/api/machines`)).json()) as {
          machines: Machine[]
        }
      ).machines
    const local = async () => (await machines()).find((m) => m.id === "local")!
    const expected = (await readComputerName()) ?? plainHostname()
    assert.equal((await local()).label, expected)
    assert.equal((await local()).defaultLabel, expected)

    const rename = (id: string, label: string) =>
      fetch(`${smith.url}/api/machines/${id}/rename`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ label }),
      })

    let rpcId = 0
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await fetch(`${smith.url}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: ++rpcId,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      })
      return (
        (await response.json()) as {
          result: {
            content: Array<{ text: string }>
            structuredContent?: Record<string, unknown>
            isError?: boolean
          }
        }
      ).result
    }
    // Before the rename, "studio" is no machine.
    assert.equal(
      (await call("list_agents", { machine: "studio" })).isError,
      true
    )

    // Open web clients get a machines event with the new label.
    const events = await fetch(`${smith.url}/api/machines/events`)
    const reader = events.body!.getReader()
    const decoder = new TextDecoder()
    let stream = ""
    const nextLabel = async (wanted: string) => {
      for (;;) {
        const { value, done } = await reader.read()
        assert.ok(!done, "the event stream ended")
        stream += decoder.decode(value, { stream: true })
        for (const line of stream.split("\n")) {
          if (!line.startsWith("data: ")) continue
          const event = JSON.parse(line.slice(6)) as {
            type: string
            machines?: Machine[]
          }
          const label = event.machines?.find((m) => m.id === "local")?.label
          if (event.type === "machines" && label === wanted) return
        }
      }
    }
    await nextLabel(expected)

    const renamed = await rename("local", "Studio")
    assert.equal(renamed.status, 200)
    const answer = (await renamed.json()) as { machines: Machine[] }
    assert.equal(answer.machines.find((m) => m.id === "local")?.label, "Studio")
    await nextLabel("Studio")
    await reader.cancel()
    assert.equal(readCustomLabel(hubFile(data)), "Studio")

    // MCP: the hub's label names the local machine, in any case.
    const listed = await call("list_agents", { machine: "studio" })
    assert.equal(listed.isError, undefined, listed.content[0]?.text)
    const missing = await call("read_agent", { id: "Studio:s999999" })
    assert.match(missing.content[0]!.text, /Unknown agent: s999999/)
    const listedMachines = await call("list_machines", {})
    assert.match(listedMachines.content[0]!.text, /Studio/)

    // The labels of the hub and of a machine stay apart.
    assert.equal((await rename("local", "WorkBox")).status, 400)
    assert.equal((await rename("m_abcd12", "studio")).status, 400)
    assert.equal((await local()).label, "Studio")

    // The label stays after a restart.
    await smith.stop()
    smith = await startSmith(data)
    assert.equal((await local()).label, "Studio")

    // The CLI goes through the running hub: by label, then a reset.
    const byLabel = await cli(data, smith.env, [
      "machine",
      "rename",
      "studio",
      "--label",
      "Desk",
    ])
    assert.equal(byLabel.code, 0, byLabel.stderr)
    assert.match(byLabel.stdout, /Renamed this hub to Desk/)
    assert.equal((await local()).label, "Desk")
    const reset = await cli(data, smith.env, [
      "machine",
      "rename",
      "local",
      "--reset",
    ])
    assert.equal(reset.code, 0, reset.stderr)
    assert.equal((await local()).label, expected)
    const taken = await cli(data, smith.env, [
      "machine",
      "rename",
      "local",
      "--label",
      "workbox",
    ])
    assert.notEqual(taken.code, 0)
  } finally {
    await smith.stop()
  }

  // Without a hub, the CLI writes hub.json.
  const offline = await cli(data, process.env, [
    "machine",
    "rename",
    "local",
    "--label",
    "Attic",
  ])
  assert.equal(offline.code, 0, offline.stderr)
  assert.equal(readCustomLabel(hubFile(data)), "Attic")
  const cleared = await cli(data, process.env, [
    "machine",
    "rename",
    "attic",
    "--label",
    "",
  ])
  assert.equal(cleared.code, 0, cleared.stderr)
  assert.equal(readCustomLabel(hubFile(data)), undefined)
})
