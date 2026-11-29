/**
 * The machine setup that `smith machine add` and the web dialog share
 * (`machines/setup.ts`), the web jobs (`machines/setup-jobs.ts`), and
 * their routes. A fake transport stands in for SSH.
 */
import assert from "node:assert/strict"
import { chmodSync, readFileSync, writeFileSync } from "node:fs"
import { Agent, createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { test } from "node:test"

import { Router } from "../src/http.ts"
import type { MachineInfo } from "../src/machines/manager.ts"
import {
  readProfiles,
  writeProfiles,
  type MachineProfile,
} from "../src/machines/profiles.ts"
import { addMachineSetupRoutes } from "../src/machines/routes.ts"
import {
  SetupJobs,
  type SetupHost,
  type SetupJob,
} from "../src/machines/setup-jobs.ts"
import {
  isUnknownHostKey,
  needsTerminalInput,
  runSetup,
  SetupCanceled,
  type HostKey,
  type SetupQuestion,
  type SetupStepId,
  type SetupStepState,
  type SetupTransport,
} from "../src/machines/setup.ts"
import {
  parseFingerprints,
  parseServerHostKey,
  parseSshConfig,
  SshTransport,
} from "../src/machines/ssh.ts"
import { TransportError, type ExecResult } from "../src/machines/transport.ts"
import { tempDir } from "./support.ts"

const KEY: HostKey = {
  host: "box.example",
  port: 22,
  keyType: "ssh-ed25519",
  fingerprint: "SHA256:abcDEF123+/xyz",
}

/** A small HTTP server that answers the manifest of a remote Smith. */
async function manifestServer(features = ["machine-hub"]) {
  const server = createServer((_request, response) => {
    response.setHeader("content-type", "application/json")
    response.end(
      JSON.stringify({
        version: "3.2.0",
        apiContractVersion: 2,
        capabilities: { features },
      })
    )
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  return server
}

type FakeOptions = {
  /** Errors of the first `connect` calls, in order. */
  connectErrors?: Error[]
  /** The host key that SSH does not know yet. */
  unknownKey?: HostKey
  /** Smith is installed on the machine. */
  installed?: boolean
  running?: boolean
}

class FakeSetupTransport implements SetupTransport {
  readonly commands: string[][] = []
  readonly trusted: HostKey[] = []
  readonly #options: FakeOptions
  readonly #server: Server
  readonly #agent = new Agent()
  connects = 0
  installed: boolean
  running: boolean
  closed = false

  constructor(server: Server, options: FakeOptions = {}) {
    this.#server = server
    this.#options = options
    this.installed = options.installed ?? true
    this.running = options.running ?? true
  }

  async connect() {
    const error = this.#options.connectErrors?.[this.connects]
    this.connects += 1
    if (error) throw error
  }

  async unknownHostKey(error: unknown) {
    if (!(error instanceof TransportError)) return undefined
    return isUnknownHostKey(`${error.message}\n${error.stderr}`)
      ? this.#options.unknownKey
      : undefined
  }

  async trustHostKey(key: HostKey) {
    this.trusted.push(key)
  }

  async exec(argv: string[]): Promise<ExecResult> {
    this.commands.push(argv)
    const command = argv.join(" ")
    if (argv[0] === "sh" && command.includes("npm install")) {
      this.installed = true
      return { code: 0, stdout: "", stderr: "" }
    }
    if (argv[0] === "sh")
      return {
        code: 0,
        stdout: [
          "path=/usr/bin",
          "os=Linux",
          "node=/n/bin v22.20.0",
          ...(this.installed ? ["smith=/home/ali/.local/bin/smith"] : []),
        ].join("\n"),
        stderr: "",
      }
    if (command.includes("--version"))
      return { code: 0, stdout: "3.2.0\n", stderr: "" }
    if (command.includes("--help"))
      return { code: 0, stdout: "smith serve --detach", stderr: "" }
    if (command.includes("status --json"))
      return this.running
        ? {
            code: 0,
            stdout: JSON.stringify({
              pid: 1,
              port: 4141,
              host: "127.0.0.1",
              version: "3.2.0",
            }),
            stderr: "",
          }
        : { code: 1, stdout: "Smith is not running.", stderr: "" }
    if (command.includes(" serve ")) {
      this.running = true
      return { code: 0, stdout: "", stderr: "" }
    }
    return { code: 127, stdout: "", stderr: `unknown: ${command}` }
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
  async close() {
    this.closed = true
  }
}

const PROFILE: MachineProfile = {
  id: "m_abc123",
  label: "box",
  target: "ali@box.example",
  dataDir: null,
  enabled: true,
}

function recorder(answers: boolean[] = []) {
  const lines: string[] = []
  const questions: SetupQuestion[] = []
  const steps: Array<[SetupStepId, SetupStepState, string | undefined]> = []
  return {
    lines,
    questions,
    steps,
    reporter: {
      log: (line: string) => lines.push(line),
      step: (id: SetupStepId, state: SetupStepState, detail?: string) =>
        steps.push([id, state, detail]),
      confirm: async (question: SetupQuestion) => {
        questions.push(question)
        return answers.shift() ?? false
      },
    },
  }
}

const HOST_KEY_ERROR = new TransportError(
  "Host key verification failed.",
  255,
  "No ED25519 host key is known for box.example and you have requested strict checking.\nHost key verification failed."
)

void test("setup asks about an unknown host key, trusts it, and connects", async () => {
  const server = await manifestServer()
  try {
    const transport = new FakeSetupTransport(server, {
      connectErrors: [HOST_KEY_ERROR],
      unknownKey: KEY,
    })
    const record = recorder([true])
    const result = await runSetup({
      profile: PROFILE,
      transport,
      dir: await tempDir("smith-setup-"),
      install: true,
      reporter: record.reporter,
      signal: new AbortController().signal,
      version: "3.2.0",
    })
    assert.deepEqual(result, { port: 4141, version: "3.2.0" })
    assert.equal(record.questions[0]?.kind, "host-key")
    assert.match(
      record.questions[0]!.text,
      /ED25519 key fingerprint is SHA256:/
    )
    assert.deepEqual(transport.trusted, [KEY])
    assert.equal(transport.connects, 2)
    // The terminal lines stay those of `smith machine add`.
    assert.deepEqual(record.lines, [
      "Connecting to ali@box.example with SSH…",
      "Connected.",
      "Node.js v22.20.0 in /n/bin",
      "smith 3.2.0 at /home/ali/.local/bin/smith",
      "Smith 3.2.0 runs on box (port 4141).",
    ])
    assert.deepEqual(
      record.steps.map(([id, state]) => `${id}:${state}`),
      [
        "ssh:running",
        "ssh:done",
        "node:running",
        "node:done",
        "smith:running",
        "smith:done",
        "start:running",
        "install:skipped",
        "start:done",
      ]
    )

    // No: nothing is trusted, and the setup stops.
    const refused = new FakeSetupTransport(server, {
      connectErrors: [HOST_KEY_ERROR],
      unknownKey: KEY,
    })
    await assert.rejects(
      runSetup({
        profile: PROFILE,
        transport: refused,
        dir: await tempDir("smith-setup-"),
        install: true,
        reporter: recorder([false]).reporter,
        signal: new AbortController().signal,
      }),
      (error) => error instanceof SetupCanceled
    )
    assert.deepEqual(refused.trusted, [])
  } finally {
    server.close()
  }
})

void test("setup installs a missing Smith only after a yes, and starts it", async () => {
  const server = await manifestServer()
  try {
    const transport = new FakeSetupTransport(server, {
      installed: false,
      running: false,
    })
    const record = recorder([true])
    await runSetup({
      profile: PROFILE,
      transport,
      dir: await tempDir("smith-setup-"),
      install: true,
      reporter: record.reporter,
      signal: new AbortController().signal,
      version: "3.2.0",
    })
    assert.equal(record.questions.length, 1)
    assert.deepEqual(
      { ...record.questions[0], text: undefined },
      { kind: "install", text: undefined, version: "3.2.0" }
    )
    assert.ok(
      transport.commands.some((argv) =>
        argv.join(" ").includes("@alivault/smith@3.2.0")
      )
    )
    assert.ok(transport.commands.some((argv) => argv.includes("serve")))
    assert.ok(record.lines.includes("Installing…"))
    assert.ok(record.lines.includes("Starting Smith on box…"))
    assert.ok(
      record.steps.some(([id, state]) => id === "install" && state === "done")
    )

    // A no installs nothing.
    const refused = new FakeSetupTransport(server, { installed: false })
    await assert.rejects(
      runSetup({
        profile: PROFILE,
        transport: refused,
        dir: await tempDir("smith-setup-"),
        install: true,
        reporter: recorder([false]).reporter,
        signal: new AbortController().signal,
      }),
      /Smith is not installed/
    )
    assert.ok(
      !refused.commands.some((argv) => argv.join(" ").includes("npm install"))
    )

    // Without `install` (`smith machine reconnect`), it does not ask.
    const record2 = recorder([true])
    await assert.rejects(
      runSetup({
        profile: PROFILE,
        transport: new FakeSetupTransport(server, { installed: false }),
        dir: await tempDir("smith-setup-"),
        install: false,
        reporter: record2.reporter,
        signal: new AbortController().signal,
      }),
      /smith was not found on box\. Run: smith machine add ali@box\.example/
    )
    assert.equal(record2.questions.length, 0)
  } finally {
    server.close()
  }
})

void test("SSH errors tell a password, an unknown host key, and a changed key apart", () => {
  assert.equal(
    needsTerminalInput("ali@box: Permission denied (publickey,password)."),
    true
  )
  assert.equal(
    needsTerminalInput(
      "ali@box: Permission denied (publickey,keyboard-interactive)."
    ),
    true
  )
  assert.equal(
    needsTerminalInput("Enter passphrase for key '/home/a/.ssh/id_ed25519':"),
    true
  )
  assert.equal(
    needsTerminalInput("ssh: connect to host box port 22: Connection refused"),
    false
  )
  assert.equal(
    needsTerminalInput(
      "@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@\nPassword authentication is disabled"
    ),
    false
  )
  assert.equal(isUnknownHostKey(HOST_KEY_ERROR.stderr), true)
  assert.equal(
    isUnknownHostKey(
      "WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!\nHost key verification failed."
    ),
    false
  )
  assert.deepEqual(
    parseServerHostKey(
      "debug1: Connecting to box [10.0.0.2] port 22.\ndebug1: Server host key: ssh-ed25519 SHA256:abcDEF123+/xyz\n"
    ),
    { keyType: "ssh-ed25519", fingerprint: "SHA256:abcDEF123+/xyz" }
  )
  assert.deepEqual(
    parseSshConfig("user ali\nhostname box.example\nport 2222\n"),
    { hostname: "box.example", port: 2222, hostKeyAlias: undefined }
  )
  assert.deepEqual(
    parseFingerprints("256 SHA256:abcDEF123+/xyz box.example (ED25519)\n"),
    ["SHA256:abcDEF123+/xyz"]
  )
})

void test("the SSH transport reads and trusts an unknown host key", async () => {
  const dir = await tempDir("smith-ssh-key-")
  const log = join(dir, "calls.log")
  const program = (name: string, body: string) => {
    const file = join(dir, name)
    writeFileSync(file, `#!/bin/sh\necho "${name} $*" >> '${log}'\n${body}\n`)
    chmodSync(file, 0o755)
    return file
  }
  const ssh = program(
    "ssh",
    [
      'case "$*" in',
      '  *" -G "*) printf "hostname box.example\\nport 22\\n"; exit 0 ;;',
      "  *StrictHostKeyChecking=yes*)",
      '    echo "debug1: Server host key: ssh-ed25519 SHA256:abcDEF123+/xyz" >&2',
      '    echo "No ED25519 host key is known for box.example and you have requested strict checking." >&2',
      '    echo "Host key verification failed." >&2; exit 255 ;;',
      "  *StrictHostKeyChecking=accept-new*)",
      '    echo "debug1: Server host key: ssh-ed25519 SHA256:abcDEF123+/xyz" >&2; exit 0 ;;',
      "esac",
      "exit 0",
    ].join("\n")
  )
  const keyscan = program(
    "ssh-keyscan",
    'echo "box.example ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA"'
  )
  const keygen = program(
    "ssh-keygen",
    'cat >/dev/null; echo "256 SHA256:abcDEF123+/xyz box.example (ED25519)"'
  )
  const transport = new SshTransport({
    profile: PROFILE,
    machinesDir: join(dir, "machines"),
    ssh,
    sshKeyscan: keyscan,
    sshKeygen: keygen,
  })
  const signal = new AbortController().signal
  const key = await transport.unknownHostKey(HOST_KEY_ERROR, signal)
  assert.deepEqual(key, KEY)
  assert.equal(
    await transport.unknownHostKey(
      new TransportError("Connection refused", 255, "Connection refused"),
      signal
    ),
    undefined
  )
  await transport.trustHostKey(key!, signal)
  const calls = readFileSync(log, "utf8")
  assert.match(calls, /ssh-keyscan -T 10 -p 22 -t ed25519 box\.example/)
  assert.match(calls, /StrictHostKeyChecking=accept-new/)

  // ssh-keyscan finds another key: nothing is trusted.
  await assert.rejects(
    transport.trustHostKey({ ...KEY, fingerprint: "SHA256:other" }, signal),
    /not the key that you saw/
  )
})

/** A machine manager for the jobs: the connection goes online at once. */
function fakeHost(state: MachineInfo["state"] = "online") {
  const listeners = new Set<() => void>()
  const calls: string[] = []
  const host: SetupHost = {
    reload: () => calls.push("reload"),
    retry: (id) => {
      calls.push(`retry ${id}`)
      setImmediate(() => {
        for (const listener of listeners) listener()
      })
    },
    info: (id) => ({
      id,
      label: "box",
      target: "ali@box.example",
      dataDir: null,
      enabled: true,
      state,
      since: Date.now() + 1,
      ...(state === "online"
        ? {}
        : { problem: { kind: "stopped" as const, message: "Smith stopped" } }),
    }),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return { host, calls }
}

async function jobsWith(
  server: Server,
  options: FakeOptions = {},
  host = fakeHost().host
) {
  const dir = await tempDir("smith-setup-jobs-")
  const machinesFile = join(dir, "machines.json")
  const spawned: Array<{ jobId: string; command: string }> = []
  const transports: FakeSetupTransport[] = []
  const jobs = new SetupJobs({
    machinesFile,
    machinesDir: join(dir, "machines"),
    hubDir: dir,
    host,
    transport: () => {
      const transport = new FakeSetupTransport(server, options)
      transports.push(transport)
      return transport
    },
    terminals: {
      spawnJob: async (jobId, command) => {
        spawned.push({ jobId, command })
      },
    },
    launcher: ["/opt/node/bin/node", "/opt/smith/server/dist/smith-server.mjs"],
    version: "3.2.0",
  })
  return { jobs, machinesFile, dir, spawned, transports }
}

/** Wait until a job is in a state, or has a prompt. */
async function until(
  jobs: SetupJobs,
  id: string,
  done: (job: SetupJob) => boolean
) {
  for (let i = 0; i < 200; i++) {
    const job = jobs.get(id)!
    if (done(job)) return job
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`Timed out: ${JSON.stringify(jobs.get(id))}`)
}

void test("an add job asks with prompts, writes the profile, and waits for the hub", async () => {
  const server = await manifestServer()
  try {
    const { jobs, machinesFile, transports } = await jobsWith(server, {
      connectErrors: [HOST_KEY_ERROR],
      unknownKey: KEY,
      installed: false,
      running: false,
    })
    const started = jobs.start({
      kind: "add",
      target: "ali@box.example",
      label: "Box",
    })
    assert.equal(started.state, "running")
    assert.equal(started.label, "Box")
    const hostKey = await until(jobs, started.id, (job) => Boolean(job.prompt))
    assert.equal(hostKey.state, "waiting")
    assert.equal(hostKey.prompt?.kind, "host-key")
    assert.throws(() => jobs.answer(started.id, "wrong", true), /not open/)
    jobs.answer(started.id, hostKey.prompt!.id, true)
    const install = await until(
      jobs,
      started.id,
      (job) => job.prompt?.kind === "install"
    )
    jobs.answer(started.id, install.prompt!.id, true)
    const done = await until(jobs, started.id, (job) => Boolean(job.endedAt))
    assert.equal(done.state, "done", JSON.stringify(done.error))
    assert.equal(done.added, true)
    assert.deepEqual(
      done.steps.map((step) => `${step.id}:${step.state}`),
      [
        "ssh:done",
        "node:done",
        "smith:skipped",
        "install:done",
        "start:done",
        "connect:done",
      ]
    )
    const profiles = readProfiles(machinesFile)
    assert.equal(profiles.length, 1)
    assert.equal(profiles[0]!.label, "Box")
    assert.equal(profiles[0]!.target, "ali@box.example")
    assert.ok(transports[0]!.closed)

    // The same label again is refused before any SSH work.
    assert.throws(
      () => jobs.start({ kind: "add", target: "ali@other", label: "box" }),
      /exists/
    )
    // A target that would be an ssh option is refused.
    assert.throws(
      () => jobs.start({ kind: "add", target: "-oProxyCommand=touch /tmp/x" }),
      /Invalid SSH target/
    )
    assert.throws(
      () => jobs.start({ kind: "add", target: "a b" }),
      /Invalid SSH target/
    )
  } finally {
    server.close()
  }
})

void test("a password failure offers a terminal with a command the hub builds", async () => {
  const server = await manifestServer()
  try {
    const { jobs, spawned, dir, machinesFile } = await jobsWith(server, {
      connectErrors: [
        new TransportError(
          "ali@box.example: Permission denied (publickey,password).",
          255,
          "ali@box.example: Permission denied (publickey,password)."
        ),
      ],
    })
    const started = jobs.start({
      kind: "add",
      target: "ssh://ali@box.example:2222",
      label: "it's box",
      dataDir: "~/smith data",
    })
    const failed = await until(jobs, started.id, (job) => Boolean(job.endedAt))
    assert.equal(failed.state, "failed")
    assert.equal(failed.error?.needsTerminal, true)
    assert.match(failed.error?.message ?? "", /password/)
    assert.match(failed.error?.detail ?? "", /Permission denied/)
    assert.equal(failed.steps[0]?.state, "failed")
    assert.deepEqual(readProfiles(machinesFile), [])

    const opened = await jobs.openTerminal(started.id)
    assert.match(opened.jobId, /^msetup[a-f0-9]+$/)
    assert.equal(
      opened.command,
      `/opt/node/bin/node /opt/smith/server/dist/smith-server.mjs machine add ssh://ali@box.example:2222 --label 'it'"'"'s box' --data-dir '~/smith data' --hub-dir ${dir}`
    )
    // The terminal shows the command, then runs it.
    assert.equal(spawned.length, 1)
    assert.equal(spawned[0]!.jobId, opened.jobId)
    assert.ok(spawned[0]!.command.startsWith("printf '%s\\n' '$ /opt/node"))
    assert.ok(spawned[0]!.command.endsWith(`; ${opened.command}`))

    // A repair runs `machine reconnect` with the machine ID.
    writeProfiles(machinesFile, [PROFILE])
    const repair = jobs.start({ kind: "repair", id: PROFILE.id })
    await until(jobs, repair.id, (job) => Boolean(job.endedAt))
    assert.match(
      jobs.terminalCommand(repair.id),
      / machine reconnect m_abc123 --hub-dir /
    )
  } finally {
    server.close()
  }
})

void test("a repair job fails with the hub's problem, and cancel stops a prompt", async () => {
  const server = await manifestServer()
  try {
    const { host, calls } = fakeHost("attention")
    const { jobs, machinesFile } = await jobsWith(server, {}, host)
    writeProfiles(machinesFile, [
      PROFILE,
      { ...PROFILE, id: "m_off000", label: "off", enabled: false },
    ])
    assert.throws(
      () => jobs.start({ kind: "repair", id: "m_nope00" }),
      /Unknown/
    )
    assert.throws(() => jobs.start({ kind: "repair", id: "off" }), /disabled/)
    const repair = jobs.start({ kind: "repair", id: "box" })
    const failed = await until(jobs, repair.id, (job) => Boolean(job.endedAt))
    assert.equal(failed.state, "failed")
    assert.equal(failed.error?.message, "Smith stopped")
    assert.ok(calls.includes(`retry ${PROFILE.id}`))
    assert.ok(!calls.includes("reload"))

    const { jobs: other } = await jobsWith(server, { installed: false })
    const waiting = other.start({ kind: "add", target: "ali@new" })
    const prompt = await until(other, waiting.id, (job) => Boolean(job.prompt))
    assert.equal(prompt.prompt?.kind, "install")
    other.cancel(waiting.id)
    const canceled = await until(other, waiting.id, (job) =>
      Boolean(job.endedAt)
    )
    assert.equal(canceled.state, "failed")
    assert.equal(canceled.error?.canceled, true)
    assert.equal(canceled.prompt, undefined)
  } finally {
    server.close()
  }
})

void test("the setup routes start, stream, answer, and open a terminal", async () => {
  const manifest = await manifestServer()
  const { jobs } = await jobsWith(manifest, {
    connectErrors: [HOST_KEY_ERROR],
    unknownKey: KEY,
  })
  const router = new Router()
  addMachineSetupRoutes(router, jobs)
  const server = createServer((request, response) => {
    void router.handle(request, response)
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const post = async (path: string, body: unknown = {}) => {
    const response = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
    return {
      status: response.status,
      data: (await response.json()) as {
        job?: SetupJob
        error?: string
        jobId?: string
      },
    }
  }
  try {
    assert.equal(
      (await post("/api/machines/setup", { target: "" })).status,
      400
    )
    assert.equal((await post("/api/machines/m_nope00/repair")).status, 404)
    assert.equal((await post("/api/machines/local/repair")).status, 400)
    const started = await post("/api/machines/setup", {
      target: "ali@box.example",
    })
    assert.equal(started.status, 200)
    const id = started.data.job!.id

    // The stream sends the job, then each change.
    const abort = new AbortController()
    const events = await fetch(`${base}/api/machines/setup/${id}/events`, {
      signal: abort.signal,
    })
    const reader = events.body!.getReader()
    let text = ""
    while (!text.includes('"kind":"host-key"')) {
      const { value, done } = await reader.read()
      if (done) break
      text += Buffer.from(value).toString("utf8")
    }
    assert.match(text, /"type":"machine_setup"/)
    abort.abort()

    const job = (
      (await (await fetch(`${base}/api/machines/setup/${id}`)).json()) as {
        job: SetupJob
      }
    ).job
    assert.equal(job.prompt?.kind, "host-key")
    assert.equal(
      (await post(`/api/machines/setup/${id}/answer`, { prompt: "x" })).status,
      409
    )
    const answered = await post(`/api/machines/setup/${id}/answer`, {
      prompt: job.prompt!.id,
      yes: true,
    })
    assert.equal(answered.status, 200)
    const done = await until(jobs, id, (entry) => Boolean(entry.endedAt))
    assert.equal(done.state, "done")
    // Only a failed setup opens a terminal.
    assert.equal((await post(`/api/machines/setup/${id}/terminal`)).status, 409)
    assert.equal((await fetch(`${base}/api/machines/setup/s_nope`)).status, 404)
    assert.equal((await post(`/api/machines/setup/s_nope/cancel`)).status, 404)
  } finally {
    server.close()
    manifest.close()
  }
})
