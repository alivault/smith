import assert from "node:assert/strict"
import test from "node:test"
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1"
import { Profile } from "./contract.ts"
import { registerProfiles } from "./worker.ts"

// Keep the actual worker implementations, substituting just the document and
// the host. No machine grant, Chord session, provider or shell is involved.
function fixture() {
  const state = { value: { state: { mode: "unbound" } } }
  const extra = { value: { snapshot: "" } }
  let first = true
  const local = {
    document: () => {
      if (first) {
        first = false
        return state
      }
      return extra
    },
    registry: () => ({ value: undefined }),
    tx: (run: (tx: unknown) => Promise<unknown>) =>
      run({
        draft: async (doc: unknown) =>
          doc === state ? state.value : extra.value,
      }),
  }
  type Gate = {
    check: (
      input: { conversation: string; tool: string; nested: boolean },
      context: typeof ctx
    ) => Promise<unknown>
  }
  type Remote = {
    bind: (
      input: {
        name: string
        machine: string
        folder: string
        snapshot?: string
      },
      context: typeof ctx
    ) => Promise<unknown>
  }
  type Admission = {
    admit: (
      args: object,
      principal: { kind: string }
    ) => { value: { kind: string } }
  }
  let gate!: Gate, remote!: Remote, admission!: Admission
  const host = {
    serve(
      contract: unknown,
      make: (...args: unknown[]) => unknown,
      options: Admission
    ) {
      if (contract !== Profile) {
        gate = make({}, local) as Gate
        return
      }
      admission = options
      remote = make({ session: "session" }, null, null, {
        get: () => gate,
        registry: () => ({ value: { session: "session" } }),
      }) as Remote
    },
  }
  const extension = registerProfiles(host as never, {} as never)
  return {
    extension,
    state,
    admit: (kind: string) => admission.admit({}, { kind }).value.kind,
    extra,
    bind: (snapshot?: string) =>
      remote.bind(
        { name: "reviewer", folder: "/", machine: "device", snapshot },
        ctx
      ),
    check: (tool: string, conversation = "1", nested = false) =>
      gate.check({ tool, conversation, nested }, ctx),
  }
}

test("worker accepts server only; same lock applies to all conversations, absent grants refuse read and shell", async () => {
  const worker = fixture()
  assert.equal(worker.admit("server"), "allow")
  for (const kind of ["worker", "person", "plugin"])
    assert.equal(worker.admit(kind), "deny")
  await worker.bind()
  await assert.rejects(worker.bind(), /locked/)
  for (const conversation of ["1", "2"]) {
    await worker.check("todo", conversation)
    await assert.rejects(worker.check("todo", conversation, true))
    for (const tool of [
      "read",
      "bash",
      "smith_sandbox_bash",
      "job_start",
      "worktree_create",
      "browser",
      "edit",
      "codemode",
    ])
      await assert.rejects(worker.check(tool, conversation))
  }
})

test("the first normal tool makes later binding impossible, even on another branch", async () => {
  const worker = fixture()
  await worker.check("write", "2")
  assert.equal(worker.state.value.state.mode, "full")
  await assert.rejects(worker.bind(), /locked/)
  await worker.check("bash")
  await assert.rejects(worker.check("smith_sandbox_bash"))
})

test("an unavailable worker store blocks instead of implicitly trusting the call", async () => {
  const { extension } = fixture()
  const gate = extension.hooks?.find((hook) => hook.task === "pi.tool")
    ?.handlers as {
    beforeTool: (
      call: object,
      api: object,
      context: typeof ctx
    ) => Promise<{ block: string }>
  }
  const result = await gate.beforeTool(
    { name: "read" },
    { conversationId: 1 },
    ctx
  )
  assert.ok(result.block)
  assert.equal(extension.tools?.[0].replay, "unsafe")
})

test("custom restrictions cannot loosen or replace the built-in lock", async () => {
  const worker = fixture()
  const preset = {
    name: "no-notes",
    base: "reviewer",
    denyTools: ["todo"],
    denyCommands: [],
  }
  await assert.rejects(
    worker.bind(JSON.stringify({ ...preset, base: "builder" }))
  )
  await worker.bind(JSON.stringify(preset))
  await assert.rejects(worker.check("todo"))
  await worker.check("ask_user")
  await assert.rejects(worker.check("write"))
  await assert.rejects(worker.bind())
  worker.extra.value.snapshot = "invalid"
  await assert.rejects(worker.check("ask_user"))
})
