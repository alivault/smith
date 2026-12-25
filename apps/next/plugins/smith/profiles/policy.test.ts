import assert from "node:assert/strict"
import test from "node:test"
import { checkValue } from "@earendil-works/pi-roam/v1"
import type { MachineId } from "@earendil-works/pi-roam/v1/environments"
import { Binding } from "./contract.ts"
import { decision, lock, permits, shell } from "./policy.ts"

const binding: Binding = {
  machine: "device" as MachineId,
  folder: "/project",
  name: "reviewer",
}

test("profile binding has no full, network, or custom command option", () => {
  assert.equal(checkValue(Binding, binding), undefined)
  for (const bad of [
    { name: "full" },
    { name: "sandbox-net" },
    { folder: "" },
    { machine: "" },
    { command: "override" },
  ])
    assert.notEqual(checkValue(Binding, { ...binding, ...bad }), undefined)
})

test("the first binding or ordinary tool locks the entire session", () => {
  const empty = { mode: "unbound" } as const
  assert.equal(decision(empty, "read", false), "deny")
  const full = lock(empty)
  assert.deepEqual(full, { mode: "full" })
  assert.equal(decision(full, "bash", false), "allow")
  assert.equal(decision(full, "plugin", true), "allow")
  assert.equal(decision(full, shell, false), "deny")
  const restricted = lock(empty, binding)
  assert.deepEqual(restricted, { mode: "restricted", binding })
  for (const current of [full, restricted]) {
    const persisted = JSON.parse(JSON.stringify(current))
    assert.deepEqual(lock(persisted), current)
    assert.throws(() => lock(persisted, binding), /locked/)
    assert.throws(
      () => lock(persisted, { ...binding, folder: "/other" }),
      /locked/
    )
  }
})

test("restricted tools are direct only and unknown tools are refused for each profile", () => {
  for (const name of ["read-only", "reviewer", "researcher"] as const) {
    const policy = lock({ mode: "unbound" }, { ...binding, name })
    for (const tool of ["read", "todo", "ask_user", "reply", shell]) {
      assert.equal(decision(policy, tool, true), "deny")
      assert.equal(
        decision(policy, tool, false),
        tool === "read" ? "read" : tool === shell ? "bash" : "allow"
      )
    }
    for (const tool of [
      "bash",
      "write",
      "edit",
      "codemode",
      "job_start",
      "handoff",
      "terminal",
      "browser",
      "pi__subagents__tools__send",
      "unknown",
      "__proto__",
    ])
      assert.equal(decision(policy, tool, false), "deny")
  }
})

test("both current location and live machine and coding permissions are mandatory", () => {
  const access = { location: binding, work: true, use: true, disabled: [] }
  for (const tool of ["read", "bash"] as const) {
    assert.ok(permits(binding, tool, access))
    for (const change of [
      { location: undefined },
      { location: { ...binding, folder: "/other" } },
      { location: { ...binding, machine: "remote" } },
      { work: false },
      { use: false },
      { disabled: undefined },
      { disabled: [tool] },
    ])
      assert.equal(permits(binding, tool, { ...access, ...change }), false)
  }
})

test("builder keeps native write and shell without adding browser or other agents", () => {
  const builder = lock({ mode: "unbound" }, { ...binding, name: "builder" })
  for (const name of ["read", "edit", "write", "bash"])
    assert.equal(decision(builder, name, false), name)
  for (const name of [
    "browser",
    "codemode",
    "pi__subagents__tools__send",
    shell,
    "worktree_create",
  ])
    assert.equal(decision(builder, name, false), "deny")
  assert.equal(decision(builder, "bash", true), "deny")
  assert.equal(decision(builder, "job_start", false), "bash")
})
