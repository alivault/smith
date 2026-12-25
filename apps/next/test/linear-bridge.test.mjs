import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { createBridge } from "../lib/linear-bridge.mjs"

const created = {
  action: "created",
  sessionId: "linear-1",
  appUserId: "app",
  organizationId: "org",
  issueId: "issue-1",
  comment: "Look here",
}
const prompted = {
  ...created,
  action: "prompted",
  activityId: "a1",
  body: "Grid",
}
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "smith-bridge-"))
  const calls = [],
    approvals = [],
    activities = [],
    reports = []
  const state = {
    active: true,
    ok: true,
    workspace: "project",
    response: { answer: "Result", run: "idle" },
    install: "install-1",
  }
  const service = {
    status: () => ({
      connected: true,
      appUserId: "app",
      organizationId: "org",
    }),
    installation: () => state.install,
    issue: async (id) => ({
      id,
      identifier: "X-1",
      title: "Example\x1b[31m",
      description: "Untrusted\u202e text",
    }),
    workspaceFor: () => state.workspace,
    activity: async (session, content) => activities.push([session, content]),
  }
  const config = {
    dir,
    service,
    active: () => state.active,
    report: (id, status) => reports.push(status),
    approve: async (label, text) => {
      approvals.push([label, text])
      return typeof state.ok === "function" ? state.ok(label) : state.ok
    },
    invoke: async (request, options) => {
      calls.push(request)
      switch (request.action) {
        case "projects":
          return {
            projects: [
              { id: "project", name: "Project" },
              { id: "changed", name: "Elsewhere" },
            ],
          }
        case "new":
          if (state.fail) throw new Error("uncertain")
          return { session: "smith-1", before: 1 }
        case "show":
          return options?.wait
            ? state.response
            : (state.status ?? { run: "idle" })
        case "answer":
        case "send":
          return { before: 2 }
        case "stop":
          return { stopped: true }
        default:
          throw new Error("unexpected call")
      }
    },
  }
  const bridge = createBridge(config)
  t.after(async () => {
    await bridge.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { bridge, state, calls, reports, approvals, activities, config }
}
test("only an approved, mapped issue can start a session; never post an unapproved result", async (t) => {
  const { bridge, state, calls, approvals, activities, reports, config } =
    setup(t)
  await bridge.accept({ ...created, appUserId: "someone" })
  await bridge.accept({ ...created, organizationId: "elsewhere" })
  assert.equal(calls.length, 0)
  state.workspace = undefined
  await bridge.accept({ ...created, sessionId: "unmapped" })
  assert.equal(reports.at(-1), "unmapped")
  assert.equal(activities.length, 0)
  state.workspace = "project"
  state.ok = false
  await bridge.accept({ ...created, sessionId: "denied" })
  assert.equal(calls.filter((c) => c.action === "new").length, 0)
  assert.equal(activities.length, 0)
  state.ok = (label) => !label.startsWith("Post")
  await Promise.all([bridge.accept(created), bridge.accept(created)])
  assert.equal(calls.filter((c) => c.action === "new").length, 1)
  assert.equal(calls.find((c) => c.action === "new").workspace, "project")
  assert.equal(activities.length, 1)
  assert.equal(activities[0][1].type, "thought")
  assert.equal(reports.at(-1), "private")
  assert.ok(approvals.every(([, text]) => !/[\x1b\u202e]/.test(text)))
  const file = join(config.dir, "smith-linear-events.sqlite")
  assert.equal(statSync(file).mode & 0o077, 0)
  assert.ok(!readFileSync(file).includes("Untrusted"))
})
test("follow-ups, questions and stop use the confirmed agent only; reject changed mappings and installs", async (t) => {
  const { bridge, state, calls, activities, reports } = setup(t)
  state.response = {
    needsInput: true,
    question: { id: "q1", prompt: "Choose layout" },
  }
  await bridge.accept(created)
  assert.deepEqual(activities.at(-1), [
    "linear-1",
    { type: "elicitation", body: "Choose layout" },
  ])
  state.status = state.response
  state.response = { run: "idle", answer: "All done" }
  await bridge.accept(prompted)
  assert.equal(calls.find((c) => c.action === "answer").session, "smith-1")
  assert.equal(activities.at(-1)[1].body, "All done")
  state.status = { run: "idle" }
  await bridge.accept({ ...prompted, activityId: "a2" })
  assert.equal(calls.find((c) => c.action === "send").session, "smith-1")
  await bridge.accept({ ...prompted, activityId: "a3", signal: "stop" })
  assert.deepEqual(calls.at(-1), { action: "stop", session: "smith-1" })
  state.workspace = "changed"
  await bridge.accept({ ...prompted, activityId: "a4" })
  assert.equal(reports.at(-1), "unmapped")
  state.install = "different"
  await bridge.accept({ ...prompted, activityId: "a5" })
  assert.equal(reports.at(-1), "unknown")
})
test("uncertain dispatch is not repeated after restart, invalidation cancels pending approval", async (t) => {
  const { bridge, state, calls, config, reports } = setup(t)
  state.fail = true
  await bridge.accept(created)
  assert.equal(reports.at(-1), "unknown-outcome")
  const other = createBridge(config)
  try {
    await other.accept(created)
    state.ok = () => {
      state.active = false
      return true
    }
    await other.accept({ ...created, sessionId: "second" })
    assert.equal(calls.filter((c) => c.action === "new").length, 1)
  } finally {
    await other.close()
  }
})

test("stop wakes the correct outstanding wait without bypassing approval", async (t) => {
  const { bridge, config, activities, approvals, state } = setup(t)
  const polling = Promise.withResolvers()
  const original = config.invoke
  const second = createBridge({
    ...config,
    invoke: (request, options, signal) => {
      if (!options?.wait) return original(request, options)
      polling.resolve()
      return new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        })
      )
    },
  })
  try {
    const start = second.accept(created)
    await polling.promise
    state.ok = false
    await second.accept({ ...prompted, signal: "stop" })
    await start
    assert.match(approvals.at(-1)[1], /Action: stop smith-1/)
    assert.equal(activities.length, 1)
  } finally {
    await second.close()
  }
})
