/**
 * Tailscale SSH in check mode: SSH prints a login URL and waits until the
 * user approves the connection in a browser. Fakes only: a fake transport,
 * and a fake `ssh` program for the SSH transport.
 */
import assert from "node:assert/strict"
import { chmodSync, existsSync, rmSync, writeFileSync } from "node:fs"
import { Agent, createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { test } from "node:test"

import { MachineManager, type ManagerTimers } from "../src/machines/manager.ts"
import { writeProfiles, type MachineProfile } from "../src/machines/profiles.ts"
import { SetupJobs, type SetupJob } from "../src/machines/setup-jobs.ts"
import type { SetupTransport } from "../src/machines/setup.ts"
import { SshTransport } from "../src/machines/ssh.ts"
import {
  tailscaleCheck,
  TransportError,
  type ExecResult,
  type MachineTransport,
  type TailscaleCheck,
} from "../src/machines/transport.ts"
import { updateMachine } from "../src/machines/update.ts"
import { tempDir } from "./support.ts"

const URL_1 = "https://login.tailscale.com/a/l50e25742b22e7"
const URL_2 = "https://login.tailscale.com/a/f00ba4"
const CHECK_TEXT = (url: string) =>
  `# Tailscale SSH requires an additional check.\n# To authenticate, visit: ${url}\n`

void test("tailscaleCheck finds the check and its login URL", () => {
  assert.deepEqual(tailscaleCheck(CHECK_TEXT(URL_1)), {
    url: URL_1,
    text: `# Tailscale SSH requires an additional check.\n# To authenticate, visit: ${URL_1}`,
  })
  // Only the URL line, as the last line of an error.
  assert.equal(tailscaleCheck(`# To authenticate, visit: ${URL_1}`)?.url, URL_1)
  // Only the first line: a check without a URL yet.
  assert.deepEqual(
    tailscaleCheck("# Tailscale SSH requires an additional check."),
    { text: "# Tailscale SSH requires an additional check." }
  )
  assert.equal(
    tailscaleCheck("ali@box: Permission denied (publickey)."),
    undefined
  )
  assert.equal(
    tailscaleCheck("To authenticate, visit: https://example.com/a/1"),
    undefined
  )
})

/** Timers that run only when the test says so. */
function manualTimers() {
  let now = 1_000_000
  let next = 0
  const pending = new Map<number, { at: number; callback: () => void }>()
  const timers: ManagerTimers = {
    now: () => now,
    setTimeout(callback, ms) {
      next += 1
      pending.set(next, { at: now + ms, callback })
      return next
    },
    clearTimeout(handle) {
      pending.delete(handle as number)
    },
  }
  return {
    timers,
    delays: () => [...pending.values()].map((entry) => entry.at - now),
    async runNext() {
      const [id, entry] = [...pending.entries()].sort(
        (left, right) => left[1].at - right[1].at
      )[0]!
      pending.delete(id)
      now = Math.max(now, entry.at)
      entry.callback()
      await settle()
    },
  }
}

async function settle() {
  for (let index = 0; index < 20; index += 1) await Promise.resolve()
  await new Promise((resolve) => setImmediate(resolve))
}

async function until(read: () => boolean, ms = 5000) {
  const deadline = Date.now() + ms
  while (!read()) {
    if (Date.now() > deadline) throw new Error("Timed out")
    await new Promise((done) => setTimeout(done, 20))
  }
}

/** A remote Smith: the manifest, the summary, and the event stream. */
async function remoteServer() {
  const server = createServer((request, response) => {
    if (request.url === "/api/machine/events") {
      response.writeHead(200, { "content-type": "text/event-stream" })
      response.write(": hello\n\n")
      return
    }
    response.setHeader("content-type", "application/json")
    if (request.url === "/api/client/manifest")
      response.end(
        JSON.stringify({
          version: "3.2.0",
          apiContractVersion: 2,
          capabilities: { features: ["machine-hub"] },
        })
      )
    else if (request.url === "/api/machine/summary")
      response.end(
        JSON.stringify({
          hostname: "asahi",
          version: "3.2.0",
          projects: [],
          agents: [],
        })
      )
    else response.end(JSON.stringify({ ok: true }))
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  return server
}

function stopServer(server: Server) {
  server.closeAllConnections()
  server.close()
}

/**
 * A transport like SSH with Tailscale SSH in check mode: each `connect`
 * prints a new login URL and waits until the test approves it, or fails
 * like SSH does after the timeout.
 */
class CheckTransport implements SetupTransport {
  readonly #listeners = new Set<(check: TailscaleCheck) => void>()
  readonly #agent = new Agent()
  readonly #server: Server
  connects = 0
  aborted = 0
  /** Once approved, Tailscale lets new connections in without a check. */
  approved = false
  #waiting:
    | { approve: () => void; fail: (error: Error) => void; url: string }
    | undefined

  constructor(server: Server) {
    this.#server = server
  }

  onTailscaleCheck(listener: (check: TailscaleCheck) => void) {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  get waiting() {
    return this.#waiting?.url
  }

  connect(signal: AbortSignal) {
    this.connects += 1
    if (this.approved) return Promise.resolve()
    const url = this.connects === 1 ? URL_1 : URL_2
    return new Promise<void>((resolve, reject) => {
      const done = () => {
        this.#waiting = undefined
        signal.removeEventListener("abort", onAbort)
      }
      const onAbort = () => {
        this.aborted += 1
        done()
        reject(new Error("Aborted"))
      }
      signal.addEventListener("abort", onAbort, { once: true })
      this.#waiting = {
        url,
        approve: () => {
          done()
          resolve()
        },
        fail: (error) => {
          done()
          reject(error)
        },
      }
      const text = CHECK_TEXT(url)
      for (const listener of this.#listeners) listener(tailscaleCheck(text)!)
    })
  }

  /** The user approves the URL in the browser. */
  approve() {
    this.approved = true
    this.#waiting?.approve()
  }

  /** SSH gives up: killed by the timeout (exit code 124). */
  timeOut() {
    const url = this.#waiting?.url ?? URL_1
    this.#waiting?.fail(
      new TransportError(
        `# To authenticate, visit: ${url}`,
        124,
        CHECK_TEXT(url).trim()
      )
    )
  }

  async exec(argv: string[]): Promise<ExecResult> {
    const command = argv.join(" ")
    if (argv[0] === "sh")
      return {
        code: 0,
        stdout: "path=/usr/bin\nos=Linux\nnode=/n v22.20.0\nsmith=/s/smith\n",
        stderr: "",
      }
    if (command.includes("status --json"))
      return {
        code: 0,
        stdout: JSON.stringify({
          pid: 1,
          port: 4141,
          host: "127.0.0.1",
          version: "3.2.0",
        }),
        stderr: "",
      }
    if (command.includes("--version"))
      return { code: 0, stdout: "3.2.0\n", stderr: "" }
    if (command.includes("--help"))
      return { code: 0, stdout: "smith serve --detach", stderr: "" }
    return { code: 0, stdout: "", stderr: "" }
  }

  async attach() {}
  endpoint() {
    return {
      host: "127.0.0.1",
      port: (this.#server.address() as AddressInfo).port,
    }
  }
  agent() {
    return this.#agent
  }
  async close() {}
}

const PROFILE: MachineProfile = {
  id: "m_4c31f6",
  label: "asahi",
  target: "ali@asahi",
  dataDir: null,
  enabled: true,
}

async function managerWith(transport: MachineTransport) {
  const dir = await tempDir("smith-tailscale-")
  const file = join(dir, "machines.json")
  writeProfiles(file, [PROFILE])
  const clock = manualTimers()
  const manager = new MachineManager({
    machinesFile: file,
    machinesDir: join(dir, "machines"),
    transport: () => transport,
    timers: clock.timers,
    watch: false,
  })
  return { manager, clock, file, dir }
}

void test("the old classification: a check that timed out was a network error", async () => {
  // What the hub saw: SSH waited for the approval until the 45 s timeout
  // killed it (exit code 124, not 255), and its last line was a comment.
  const transport: MachineTransport = {
    connect: () =>
      Promise.reject(
        new TransportError(
          `# To authenticate, visit: ${URL_1}`,
          124,
          CHECK_TEXT(URL_1).trim()
        )
      ),
    exec: async () => ({ code: 0, stdout: "", stderr: "" }),
    attach: async () => {},
    endpoint: () => ({ host: "127.0.0.1", port: 9 }),
    agent: () => new Agent(),
    close: async () => {},
  }
  const { manager, clock } = await managerWith(transport)
  manager.start()
  await clock.runNext()
  const info = manager.list()[0]!
  assert.equal(info.state, "attention")
  assert.deepEqual(info.problem, {
    kind: "auth",
    reason: "tailscale-check",
    message: "Tailscale SSH needs approval to reach asahi.",
    detail: CHECK_TEXT(URL_1).trim(),
    url: URL_1,
  })
  // The attention schedule, not the fast network backoff.
  assert.deepEqual(clock.delays(), [30_000])
  await manager.close()
})

void test("a check shows at once, keeps the attempt, and goes online after the approval", async () => {
  const server = await remoteServer()
  const transport = new CheckTransport(server)
  const { manager, clock } = await managerWith(transport)
  try {
    manager.start()
    await clock.runNext()
    // SSH waits: the machine needs attention while the attempt continues.
    let info = manager.list()[0]!
    assert.equal(info.state, "attention")
    assert.equal(info.problem?.reason, "tailscale-check")
    assert.equal(info.problem?.kind, "auth")
    assert.equal(info.problem?.url, URL_1)
    assert.equal(
      info.problem?.message,
      "Tailscale SSH needs approval to reach asahi."
    )
    assert.equal(transport.waiting, URL_1)
    // No retry timer while the attempt waits: no new login URLs.
    assert.deepEqual(clock.delays(), [])
    // A change of the label does not stop the waiting attempt.
    manager.rename("asahi", "asahi-m1")
    await settle()
    assert.equal(transport.connects, 1)
    assert.equal(transport.aborted, 0)

    transport.approve()
    await until(() => manager.list()[0]!.state === "online")
    info = manager.list()[0]!
    assert.equal(info.problem, undefined)
    assert.equal(transport.connects, 1)
  } finally {
    await manager.close()
    stopServer(server)
  }
})

void test("an expired check retries on the attention schedule, and Retry works at once", async () => {
  const server = await remoteServer()
  const transport = new CheckTransport(server)
  const { manager, clock } = await managerWith(transport)
  try {
    manager.start()
    await clock.runNext()
    transport.timeOut()
    await settle()
    let info = manager.list()[0]!
    assert.equal(info.state, "attention")
    assert.equal(info.problem?.reason, "tailscale-check")
    assert.equal(info.problem?.url, URL_1)
    assert.deepEqual(clock.delays(), [30_000])

    // The next attempt prints a new URL; the state stays `attention`.
    await clock.runNext()
    info = manager.list()[0]!
    assert.equal(transport.connects, 2)
    assert.equal(info.state, "attention")
    assert.equal(info.problem?.url, URL_2)

    // Retry while SSH waits: it stops the waiting attempt and starts a new
    // one at once. After an approval, the new one connects without a check.
    transport.approved = true
    manager.retry("asahi")
    assert.equal(transport.aborted, 1)
    assert.deepEqual(clock.delays(), [0])
    await clock.runNext()
    await until(() => manager.list()[0]!.state === "online")
    assert.equal(transport.connects, 3)
  } finally {
    await manager.close()
    stopServer(server)
  }
})

void test("the SSH transport keeps a check alive and reports it", async () => {
  const dir = await tempDir("smith-tailscale-ssh-")
  const approved = join(dir, "approved")
  const ssh = join(dir, "fake-ssh")
  // `-O check` succeeds only after the approval. The master and commands
  // print the check, wait for the approval, and continue.
  writeFileSync(
    ssh,
    [
      "#!/bin/sh",
      'case "$*" in',
      `  *"-O check"*) [ -f '${approved}' ] && exit 0; exit 255 ;;`,
      '  *"-O "*) exit 0 ;;',
      "esac",
      `printf '# Tailscale SSH requires an additional check.\\n# To authenticate, visit: ${URL_1}\\n' >&2`,
      `while [ ! -f '${approved}' ]; do sleep 0.05; done`,
      'case "$*" in *" -- "*) echo ran ;; esac',
      "exit 0",
      "",
    ].join("\n")
  )
  chmodSync(ssh, 0o755)
  const transport = new SshTransport({
    profile: PROFILE,
    machinesDir: join(dir, "machines"),
    ssh,
  })
  const checks: TailscaleCheck[] = []
  const stop = transport.onTailscaleCheck((check) => {
    checks.push(check)
    writeFileSync(approved, "")
  })
  await transport.connect(new AbortController().signal)
  assert.equal(checks.length, 1)
  assert.equal(checks[0]!.url, URL_1)

  // A command (no master yet in a real case) also reports the check, and
  // its short timeout does not kill it while it waits.
  checks.length = 0
  rmSync(approved)
  const result = await transport.exec(["true"], { timeoutMs: 100 })
  assert.equal(result.code, 0)
  assert.equal(result.stdout.trim(), "ran")
  assert.equal(checks[0]?.url, URL_1)
  stop()
  assert.ok(existsSync(approved))
})

void test("a setup job shows the approval and continues after it", async () => {
  const server = await remoteServer()
  const transport = new CheckTransport(server)
  const dir = await tempDir("smith-tailscale-setup-")
  const machinesFile = join(dir, "machines.json")
  writeProfiles(machinesFile, [PROFILE])
  const jobs = new SetupJobs({
    machinesFile,
    machinesDir: join(dir, "machines"),
    hubDir: dir,
    transport: () => transport,
    host: {
      reload: () => {},
      retry: () => {},
      info: () => ({
        ...PROFILE,
        state: "online",
        since: Date.now(),
      }),
      subscribe: () => () => {},
    },
    version: "3.2.0",
  })
  try {
    const started = jobs.start({ kind: "repair", id: PROFILE.id })
    await until(() => Boolean(jobs.get(started.id)?.approval))
    let job: SetupJob = jobs.get(started.id)!
    assert.equal(job.state, "running")
    assert.deepEqual(job.approval, {
      reason: "tailscale-check",
      message: "Tailscale SSH needs approval to reach asahi.",
      url: URL_1,
    })
    assert.equal(
      job.steps.find((step) => step.id === "ssh")?.detail,
      "Waiting for approval in Tailscale"
    )
    transport.approve()
    await until(() => jobs.get(started.id)?.state === "done")
    job = jobs.get(started.id)!
    assert.equal(job.approval, undefined)
    assert.equal(job.error, undefined)

    // A check that nobody approves fails with the URL and the reason.
    const second = new CheckTransport(server)
    const jobs2 = new SetupJobs({
      machinesFile,
      machinesDir: join(dir, "machines"),
      hubDir: dir,
      transport: () => second,
      host: {
        reload: () => {},
        retry: () => {},
        info: () => undefined,
        subscribe: () => () => {},
      },
    })
    const failing = jobs2.start({ kind: "repair", id: PROFILE.id })
    await until(() => Boolean(jobs2.get(failing.id)?.approval))
    second.timeOut()
    await until(() => jobs2.get(failing.id)?.state === "failed")
    const failed = jobs2.get(failing.id)!
    assert.equal(failed.approval, undefined)
    assert.deepEqual(
      { ...failed.error, detail: undefined },
      {
        message: "Tailscale SSH needs approval to reach asahi.",
        reason: "tailscale-check",
        url: URL_1,
        detail: undefined,
      }
    )
    assert.match(failed.error?.detail ?? "", /requires an additional check/)
  } finally {
    stopServer(server)
  }
})

void test("an update over SSH that hits the check fails with the URL", async () => {
  const status = await updateMachine(
    {
      info: () => ({ ...PROFILE, state: "attention", since: 0 }),
      request: () => Promise.reject(new Error("offline")),
      retryNow: () => {},
      sshUpdate: () =>
        Promise.reject(
          new TransportError(
            `# To authenticate, visit: ${URL_1}`,
            124,
            CHECK_TEXT(URL_1)
          )
        ),
    },
    { id: PROFILE.id, label: "asahi", action: "update", target: "3.2.0" },
    { timing: { published: async () => true } }
  )
  assert.equal(status.state, "failed")
  assert.equal(status.reason, "tailscale-check")
  assert.equal(status.url, URL_1)
  assert.equal(status.message, "Tailscale SSH needs approval to reach asahi.")
})
