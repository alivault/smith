import assert from "node:assert/strict"
import test, { type TestContext } from "node:test"
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1"
import {
  createCodingTools,
  createRegistry,
  type ExecutionEnv,
  Harness,
  hook,
  ToolTask,
  MemoryStorage,
  type ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker"
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness"
import type { Bridge } from "./kept.ts"
import { Jobs, jobPart, tailOf } from "./worker.ts"

// A real Durable scheduler and conversation. Only the machine and the tool
// call's narrow API are stand-ins. No shell, model, daemon or filesystem.
async function setup(
  t: TestContext,
  exec: ExecutionEnv["exec"],
  storage = new MemoryStorage(),
  native?: { bridge: Bridge; switches?: string[]; profile?: boolean }
) {
  const gate = { enabled: true, machine: "local" }
  const registry = createRegistry()
  const part = jobPart({
    open: () => open,
    enabled: () => gate.enabled,
    bridge: native?.bridge,
  })
  registry.install({ name: "test.jobs", ...part })
  registry.install(createCodingTools())
  if (native) {
    if (native.profile !== false)
      registry.install({
        name: "alivault.smith.profile",
        hooks: [
          hook(ToolTask, {
            async beforeTool() {
              return undefined
            },
          }),
        ],
      })
    registry.install({
      name: "mock.terminal",
      tools: (native.switches ?? ["open", "read", "close"]).map((name) => ({
        ...part.tools[0]!,
        name: `pi__terminals__tools__${name}`,
      })),
    })
  }
  const h = await Harness.open(
    storage,
    {
      registry,
      models: () => {
        throw Error("unexpected model request")
      },
    },
    ctx
  )
  t.after(() => h.close(ctx))
  const root = await h.root(ctx)
  const env = { exec }
  const open = {
    durable: h,
    location: async () => ({ machine: gate.machine, folder: "/project" }),
    env: async () => env,
  } as unknown as OpenHarness
  const api = {
    agent: root.agent.bind(root),
    conversationId: root.id,
    env,
    now: Date.now,
    commit: h.commit.bind(h),
    snapshot: h.snapshot.bind(h),
  } as unknown as ToolExecutionApi
  async function call(name: string, args: Record<string, unknown> = {}) {
    const tool = part.tools.find((t) => t.name === name)!
    const result = await tool.execute(args as never, api, ctx)
    return (result as { output: { text: string }[] }).output[0]!.text
  }
  const rows = async () => (await h.snapshot(Jobs, root.id, ctx))?.rows ?? []
  async function start() {
    await call("job_start", {
      command: "build",
      name: "compile",
      timeout: 42,
      notify_on_exit: false,
    })
    return (await rows()).at(-1)!.id
  }
  return { gate, h, root, call, rows, start, part }
}

test("background command runs once, captures the bounded tail, and records exit code", async (t) => {
  let runs = 0
  const s = await setup(t, async (command, options, context) => {
    runs++
    assert.equal(command, "build")
    assert.equal(options?.timeout, 42)
    options?.onOutput?.("a".repeat(4000), context, { stream: "stdout" })
    options?.onOutput?.("\nreason", context, { stream: "stderr" })
    return { ok: true, value: { exitCode: 2 } }
  })
  const id = await s.start()
  assert.equal(
    (await s.h.waitForTask(id, ctx)).state.outcome.status,
    "completed"
  )
  assert.equal(runs, 1)
  assert.equal(await s.call("job_list"), `${id} compile: exited (2)`)
  const tail = (await s.rows())[0]!.tail
  assert.equal(tail.length, 1024)
  assert.match(tail, /\nreason$/)
  assert.equal(
    await s.call("job_output", { id }),
    `${id} compile: exited (2)\n${tail}`
  )
  assert.equal(tailOf("a\n".repeat(90) + "\x00\x1bend").split("\n").length, 60)
  assert.equal(tailOf("\x00\x1bhello"), "hello")
})

test("main-only tools respect both bash allowlist and switch; no dispatch after a move or revocation", async (t) => {
  let ran = false
  const s = await setup(t, async () => {
    ran = true
    throw Error("must not run")
  })
  for (const tool of s.part.tools) {
    assert.equal(tool.scope, "main")
    assert.equal(
      tool.replay,
      ["job_start", "job_stop"].includes(tool.name) ? "unsafe" : "safe"
    )
  }
  await s.root.configure({ tools: s.part.tools }, ctx)
  await assert.rejects(s.start(), /bash/)
  await s.root.configure({ tools: null }, ctx)
  const id = await s.start()
  s.gate.enabled = false
  for (const tool of s.part.tools)
    await assert.rejects(s.call(tool.name, { id, command: "command" }), /bash/)
  await s.h.waitForTask(id, ctx)
  assert.equal(ran, false)
  assert.notEqual((await s.rows())[0]?.status, "running")
  const other = await setup(t, async () => {
    ran = true
    throw Error("must not run")
  })
  const next = await other.start()
  other.gate.machine = "another"
  await other.h.waitForTask(next, ctx)
  assert.equal(ran, false)
})

test("live tail, stop cancels the invocation; unknown task IDs cannot be stopped", async (t) => {
  const started = Promise.withResolvers<void>()
  let aborted = false
  const s = await setup(t, async (_, options, context) => {
    options?.onOutput?.("running", context, { stream: "stdout" })
    started.resolve()
    return new Promise((_, reject) =>
      context.abortSignal!.addEventListener("abort", () => {
        aborted = true
        reject(Error("cancelled"))
      })
    )
  })
  const id = await s.start()
  s.h.resume()
  await started.promise
  await assert.rejects(s.call("job_stop", { id: id + 1 }), /Unknown job/)
  assert.match(await s.call("job_output", { id }), /\nrunning/)
  await s.call("job_stop", { id })
  assert.equal((await s.h.waitForTask(id, ctx)).state.outcome.status, "aborted")
  assert.equal(aborted, true)
  assert.equal((await s.rows())[0]?.status, "stopped")
  assert.equal((await s.rows())[0]?.tail, "running")
})

test("a reopened worker never reruns a command after dispatch intent", async (t) => {
  // Retain the same in-memory data over the two harness lifetimes.
  class Export extends MemoryStorage {
    override async close() {}
  }
  const store = new Export()
  const started = Promise.withResolvers<void>()
  let runs = 0
  const exec: ExecutionEnv["exec"] = async (_, __, context) => {
    runs++
    started.resolve()
    return new Promise((_, reject) =>
      context.abortSignal!.addEventListener("abort", () =>
        reject(Error("worker closed"))
      )
    )
  }
  const first = await setup(t, exec, store)
  const id = await first.start()
  first.h.resume()
  await started.promise
  await first.h.close(ctx)
  const second = await setup(t, exec, store)
  await second.h.waitForTask(id, ctx)
  assert.equal((await second.rows())[0]?.status, "lost")
  assert.equal(runs, 1)
})

test("at most eight active jobs per conversation", async (t) => {
  const s = await setup(t, async () => {
    throw Error("not run")
  })
  for (let i = 0; i < 8; i++) await s.start()
  await assert.rejects(s.start(), /Eight jobs/)
  assert.equal((await s.rows()).length, 8)
})

test("default completion is one plugin-authored submission, without command output", async (t) => {
  const store = new MemoryStorage()
  const s = await setup(
    t,
    async (_, options, context) => {
      options?.onOutput?.("private tail", context, { stream: "stdout" })
      return { ok: true, value: { exitCode: 0 } }
    },
    store
  )
  await s.call("job_start", { command: "do not reproduce" })
  const id = (await s.rows())[0]!.id
  assert.equal(
    (await s.h.waitForTask(id, ctx)).state.outcome.status,
    "completed"
  )
  const page = await store.scanSubmissions(
    { conversationId: s.root.id },
    10,
    undefined,
    ctx
  )
  assert.equal(page.items.length, 1)
  const message = JSON.stringify(
    (await store.scanEntries({ conversationId: s.root.id }, 10, undefined, ctx))
      .items
  )
  assert.match(message, /Background job/)
  assert.match(message, /alivault.smith/)
  assert.doesNotMatch(message, /private tail|do not reproduce/)
})

const keptArgs = { command: "build", kept: true, notify_on_exit: false }
test(
  "a kept launch cut after dispatch only looks up its exact native ID on restart",
  { timeout: 5000 },
  async (t) => {
    class Persistent extends MemoryStorage {
      override async close() {}
    }
    const store = new Persistent()
    const opening = Promise.withResolvers<void>()
    const ids: string[] = []
    let launches = 0,
      fallbacks = 0
    const fallback = async () => {
      fallbacks++
      throw Error("no fallback")
    }
    const bridge: Bridge = (target, context, work) => {
      ids.push(target.terminal)
      assert.equal(target.location.machine, "remote")
      assert.equal(target.location.folder, "/project")
      return work(
        {
          start: async ({ command }) => {
            assert.equal(command, "build")
            launches++
            opening.resolve()
            return new Promise((_, reject) =>
              context.abortSignal!.addEventListener("abort", () =>
                reject(Error("disconnected"))
              )
            )
          },
          status: async () => ({
            kind: "ended",
            output: "recovered",
            exitCode: 7,
          }),
          stop: async () => {
            throw Error("should not stop on restart")
          },
        },
        context
      )
    }
    const first = await setup(t, fallback, store, { bridge })
    first.gate.machine = "remote"
    await first.call("job_start", keptArgs)
    const { id, terminal } = (await first.rows())[0]!
    assert.match(terminal!, /^sj-[a-f0-9-]{36}$/)
    first.h.resume()
    await opening.promise
    await first.h.close(ctx)
    const second = await setup(t, fallback, store, { bridge })
    second.gate.machine = "remote"
    await second.h.waitForTask(id, ctx)
    assert.deepEqual(ids, [terminal, terminal])
    assert.equal(launches, 1)
    assert.equal(fallbacks, 0)
    assert.equal(
      await second.call("job_output", { id }),
      `${id} command: exited (7)\nrecovered`
    )
  }
)

test("no kept job when native bridge, profile hook or terminal switches are absent", async (t) => {
  let effects = 0
  const denied = async () => {
    effects++
    throw Error("no dispatch")
  }
  for (const native of [
    undefined,
    { bridge: denied, profile: false },
    ...["open", "read", "close"].map((off) => ({
      bridge: denied,
      switches: ["open", "read", "close"].filter((s) => s !== off),
    })),
  ]) {
    const s = await setup(t, denied, new MemoryStorage(), native)
    await assert.rejects(s.call("job_start", keptArgs), /Kept jobs require/)
    assert.equal((await s.rows()).length, 0)
  }
  assert.equal(effects, 0)
})

test(
  "kept job stop closes only the native ID; a failed close is not reported as stopped",
  { timeout: 5000 },
  async (t) => {
    for (const refuse of [false, true]) {
      const started = Promise.withResolvers<void>()
      const closed: string[] = []
      const bridge: Bridge = (target, context, work) =>
        work(
          {
            start: async () => null,
            status: async () => {
              started.resolve()
              return { kind: "running", output: "building" }
            },
            stop: async () => {
              closed.push(target.terminal)
              if (refuse) throw Error("denied")
              return null
            },
          },
          context
        )
      const s = await setup(
        t,
        async () => {
          throw Error("must not run")
        },
        new MemoryStorage(),
        { bridge }
      )
      await s.call("job_start", keptArgs)
      const { id, terminal } = (await s.rows())[0]!
      s.h.resume()
      await started.promise
      await s.call("job_stop", { id })
      await s.h.waitForTask(id, ctx)
      assert.deepEqual(closed, [terminal])
      assert.equal((await s.rows())[0]?.status, refuse ? "lost" : "stopped")
    }
  }
)

test(
  "kept deadline closes the exact running PTY; no second start after an ambiguous response",
  { timeout: 6000 },
  async (t) => {
    let starts = 0
    const closed: string[] = []
    const bridge: Bridge = (target, context, work) =>
      work(
        {
          start: async () => {
            starts++
            throw Error("reply lost")
          },
          status: async () => ({ kind: "running", output: "building" }),
          stop: async () => {
            closed.push(target.terminal)
            return null
          },
        },
        context
      )
    const s = await setup(
      t,
      async () => {
        throw Error("must not run")
      },
      new MemoryStorage(),
      { bridge }
    )
    await s.call("job_start", { ...keptArgs, timeout: 1 })
    const { id, terminal } = (await s.rows())[0]!
    await s.h.waitForTask(id, ctx)
    assert.equal(starts, 1)
    assert.deepEqual(closed, [terminal])
    assert.equal((await s.rows())[0]?.status, "timeout")
  }
)
