import assert from "node:assert/strict"
import test from "node:test"
import {
  BACKGROUND_CONTEXT as ctx,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1"
import type { Forward, PortsId } from "@earendil-works/pi-roam/v1/ports"
import { canClose, closeConfirmed, type Device } from "./forward.ts"

function fixture() {
  const machine = "remote" as Device["machine"]
  const ports = "ports" as PortsId
  const device: Device = {
    machine,
    name: "Builder",
    sortName: "builder",
    access: "use",
    agentsWork: false,
    status: "ready",
  }
  const row: Forward = {
    forward: "abc" as Forward["forward"],
    port: 5173,
    public: false,
    name: "preview",
    url: null,
    publicUrl: null,
    opened: null,
  }
  const calls: unknown[] = []
  const live = {
    device,
    ports,
    owner: true,
    status: { kind: "ready" as const },
    rows: [row],
    manage: {
      async close(args: unknown) {
        calls.push(args)
      },
    },
  }
  return { live, request: { machine, ports, row }, calls }
}

test("inspection is inert; confirmation closes exactly the machine and carrier ID, not a port number", async () => {
  const { live, request, calls } = fixture()
  assert.ok(canClose(live))
  assert.deepEqual(calls, [])
  await closeConfirmed(request, live, ctx)
  assert.deepEqual(calls, [{ machine: "remote", forward: "abc" }])
})

test("revoked grants, missing holds and offline machines invalidate confirmation", async () => {
  const { live, request, calls } = fixture()
  const changes: Partial<Parameters<typeof canClose>[0]>[] = [
    { owner: false },
    { manage: undefined },
    { ports: undefined },
    { status: undefined },
    { status: { kind: "none" } },
    { device: { ...live.device, status: "unavailable" } },
    { device: { ...live.device, access: "read" } },
    { device: { ...live.device, access: "none" } },
  ]
  for (const change of changes) {
    const now = { ...live, ...change }
    assert.equal(canClose(now), false)
    await assert.rejects(closeConfirmed(request, now, ctx), /changed/)
  }
  assert.deepEqual(calls, [])
})

test("stale confirmation cannot retarget a replacement or changed forward", async () => {
  const { live, request, calls } = fixture()
  const { row } = request
  for (const change of [
    { device: { ...live.device, machine: "other" as Device["machine"] } },
    { ports: "override" as PortsId },
    { rows: [] },
    { rows: [{ ...row, forward: "xyz" as Forward["forward"] }] },
    { rows: [{ ...row, port: 3000 }] },
    { rows: [{ ...row, public: true }] },
    { rows: [{ ...row, name: "new" }] },
  ]) {
    await assert.rejects(
      closeConfirmed(request, { ...live, ...change }, ctx),
      /changed/
    )
  }
  await assert.rejects(
    closeConfirmed(request, live, withAbortSignal(AbortSignal.abort(), ctx))
  )
  assert.deepEqual(calls, [])
})
