import assert from "node:assert/strict"
import test from "node:test"
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1"
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness"
import type { TaskId } from "@earendil-works/pi-roam/v1/worker"
import { access } from "./server.ts"
import { paneJobs } from "./worker.ts"
import type { Scope, StopRequest } from "./contract.ts"

test("logs require owner, session read and machine Use; stop also needs both Send and Stop", () => {
  const ticks = ["read", "send", "stop"]
  assert.equal(access(true, ticks, "use"), "stop")
  for (const bad of ["none", "read"])
    assert.equal(access(true, ticks, bad), "none")
  assert.equal(access(false, ticks, "use"), "none")
  assert.equal(access(true, undefined, "use"), "none")
  assert.equal(access(true, ["send", "stop"], "use"), "none")
  for (const tick of ["send", "stop"])
    assert.equal(
      access(
        true,
        ticks.filter((t) => t !== tick),
        "use"
      ),
      "read"
    )
})

const scope = { session: "s", conversation: "3", machine: "local" } as Scope
const stop = { id: 123, startedAt: 100, confirmed: true } as const
function fixture() {
  const stopped: number[] = []
  const row = {
    id: 123,
    name: "Build",
    startedAt: 100,
    status: "running",
    tail: "",
    command: "DO NOT INCLUDE",
  }
  const task = {
    kind: "alivault.smith.job",
    conversationId: 3,
    background: true,
    input: { location: { machine: "local" }, command: "DO NOT INCLUDE" },
    state: { status: "running" },
    abortRequested: false,
  }
  const live = new Map<TaskId, string>([[123 as TaskId, "hello"]])
  const open = {
    location: async () => ({ machine: "local" }),
    durable: {
      snapshot: async (_: unknown, conversation: number) => ({
        rows:
          conversation === 3
            ? [row, { ...row, id: 124, machine: "other", tail: "hidden" }]
            : [],
      }),
      getTask: async (id: number) => (id === 123 ? task : undefined),
      abortTask: async (id: number) => stopped.push(id),
    },
  } as unknown as OpenHarness
  function request(args?: StopRequest, at = scope, current = () => true) {
    return paneJobs(open, at, live, current, ctx, args)
  }
  return { request, task, row, stopped, live }
}

test("projection shows live tails and then the persisted tail, no command, no other machine or conversation", async () => {
  const { request, row, live } = fixture()
  assert.deepEqual(await request(), [
    {
      id: 123,
      name: "Build",
      startedAt: 100,
      status: "running",
      tail: "hello",
    },
  ])
  assert.deepEqual(
    await request(undefined, { ...scope, conversation: "4" } as Scope),
    []
  )
  await assert.rejects(
    request(undefined, { ...scope, machine: "other" } as Scope)
  )
  row.status = "exited"
  row.tail = "last lines"
  live.clear()
  assert.equal((await request())[0]?.tail, "last lines")
  await assert.rejects(request(stop))
})

test("confirmation is bound to a live job with the same task, machine, conversation and creation time", async () => {
  const { request, stopped, task } = fixture()
  await assert.rejects(
    request({ ...stop, confirmed: false } as unknown as StopRequest)
  )
  await assert.rejects(request({ ...stop, startedAt: 99 }))
  await assert.rejects(request({ ...stop, id: 124 }))
  await assert.rejects(request({ ...stop, id: 125 }))
  let current = true
  await assert.rejects(
    request(stop, scope, () => {
      const value = current
      current = false
      return value
    })
  )
  task.input.location.machine = "other"
  await assert.rejects(request(stop))
  task.input.location.machine = "local"
  task.conversationId = 9
  await assert.rejects(request(stop))
  task.conversationId = 3
  task.state.status = "terminal"
  await assert.rejects(request(stop))
  task.state.status = "running"
  task.abortRequested = true
  await assert.rejects(request(stop))
  task.abortRequested = false
  task.kind = "another.task"
  await assert.rejects(request(stop))
  task.kind = "alivault.smith.job"
  assert.deepEqual(stopped, [])
  await request(stop)
  assert.deepEqual(stopped, [123])
})
