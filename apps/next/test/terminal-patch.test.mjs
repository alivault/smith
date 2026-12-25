import test from "node:test"
import assert from "node:assert/strict"
import { findPackageJSON, stripTypeScriptTypes } from "node:module"
import { dirname, join } from "node:path"
import { readFileSync } from "node:fs"
import {
  FolderPath,
  Server,
  SessionId,
  method,
  opt,
  oneOf,
  str,
  obj,
  int,
  plugin,
  withTicks,
} from "@earendil-works/pi-roam/v1"
import { MachineId } from "@earendil-works/pi-roam/v1/environments"
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { TerminalToolsKind } from "@earendil-works/pi-roam/v1/terminals"
import { patchTerminals } from "../lib/terminal-patch.mjs"
import { replaceOnce, supported } from "../lib/branding/patch.mjs"

const base = dirname(
  findPackageJSON("@earendil-works/pi-roam", import.meta.url)
)
const read = (path) => readFileSync(join(base, path), "utf8")
const files = new Map()
patchTerminals((path, edits) =>
  files.set(
    path,
    edits.reduce(
      (text, [from, to]) => replaceOnce(text, from, to, path),
      read(path)
    )
  )
)
// Evaluate the generated declarations against the pinned public API. No
// staged or installed file is written and no PTY or server is started.
const declare = (code) => {
  const bindings = {
    FolderPath,
    Server,
    SessionId,
    method,
    opt,
    oneOf,
    str,
    obj,
    int,
    MachineId,
    ConversationKey,
    terminalsPlugin: plugin("pi.terminals"),
  }
  const body = code.slice(
    code.indexOf("terminalsPlugin.remote("),
    code.indexOf("export const TERMINAL_SWITCHES")
  )
  return Function(
    ...Object.keys(bindings),
    `return ${body}`
  )(...Object.values(bindings))
}
const remote = declare(files.get("plugins/terminals/contract.ts"))
test("pinned hooks, native adoption and cleanup; no command typed into a shell", () => {
  assert.equal(JSON.parse(read("package.json")).version, supported)
  assert.equal(
    declare(files.get("dist/plugins/terminals/contract.js")).name,
    remote.name
  )
  for (const [path, text] of files)
    if (path.endsWith(".ts")) stripTypeScriptTypes(text)
  const host = files.get("plugins/terminals/host.ts")
  assert.match(host, /argv:\["\/bin\/sh","-c",job.command\]/)
  assert.match(host, /await job.check\(\)/)
  assert.match(host, /at.platform!=="posix"/)
  assert.match(host, /opening.smithJob\?\.terminal \?\?/)
  for (const token of [
    "this.#store.insert",
    "tagFor(row)",
    "this.#recordKept",
    "this.#closeSession",
    "this.#adopt",
    "this.#reattach",
  ])
    assert.ok(host.includes(token))
})

// Exercise the actual injected server handlers against a mocked supervisor.
function mock() {
  const text = files.get("plugins/terminals/tools-object.ts")
  const body = stripTypeScriptTypes(
    text.slice(
      text.indexOf(" host.serve(SMITH_JOB_TERMINALS"),
      text.indexOf("\n\thost.serve(\n\t\tTerminalTools,")
    )
  )
  const location = { machine: "remote", folder: "/project" },
    scope = {
      ...location,
      session: "s",
      conversation: "1",
      terminal: "sj-01a2a9b9-508a-76e2-abef-dfe810c99f45",
    }
  const state = {
    location,
    main: "1",
    work: true,
    use: true,
    off: [],
    started: 0,
    stopped: 0,
  }
  let row
  const host = {
    held: () => row,
    ofSession: () => [],
    once: (_, key, run) => {
      assert.equal(key, scope.terminal)
      return run()
    },
    open: async (opening) => {
      await opening.smithJob.check()
      state.started++
      assert.equal(opening.smithJob.terminal, scope.terminal)
      assert.deepEqual(opening.location, location)
      assert.equal(opening.smithJob.command, "build")
      row = {
        row: {
          location,
          opener: opening.opener,
          run: { kind: "ended", exitCode: 4 },
        },
        ring: {
          since: () => ({ bytes: new TextEncoder().encode("output") }),
          end: 6,
        },
      }
    },
    find: (session, id) =>
      session === "s" && id === scope.terminal ? row : undefined,
    close: async (t) => {
      assert.equal(t, row)
      state.stopped++
    },
  }
  const ctx = {
    get: async (_, params) => {
      assert.equal(params.thing, "nearest")
      return {
        granted: new Set(state.use ? ["use"] : []),
        state: { value: { kind: "live" } },
        disabled: { value: state.off },
        release() {},
      }
    },
  }
  const denied = () => new Error("denied")
  const bindings = {
    SMITH_JOB_TERMINALS: remote,
    TerminalToolsKind,
    withTicks,
    admitOwnWorker: Symbol(),
    Things: {},
    RunningTerminalsRegistry: {},
    notWorkedOn: denied,
    noWindow: denied,
    liveHost: () => host,
    TOOL_SIZE: {},
    DARK: "dark",
    MAX_AGENT_TERMINALS: 8,
    plainText: (t) => t,
    givesTo: () => ({
      value: {
        nearest: { kind: TerminalToolsKind.name, depth: 0 },
        far: { kind: TerminalToolsKind.name, depth: 1 },
      },
    }),
    checkUse: async () => {
      if (!state.work) throw denied()
    },
    sessionLocations: async () => ({
      main: state.main,
      session: state.location,
    }),
  }
  let api
  const facet = {
    serve: (type, make, options) => {
      assert.equal(type, remote)
      assert.equal(options.admit, bindings.admitOwnWorker)
      api = make(scope, null, null, { get: () => ({}), registry: () => ({}) })
    },
  }
  Function(
    "host",
    ...Object.keys(bindings),
    body
  )(facet, ...Object.values(bindings))
  return { api, state, ctx, start: () => api.start({ command: "build" }, ctx) }
}
test("server refuses wrong folder, machine, main, Work, Use, or switched off terminal capabilities", async () => {
  for (const denied of [
    { location: { machine: "remote", folder: "/wrong" } },
    { location: { machine: "local", folder: "/project" } },
    { main: "2" },
    { work: false },
    { use: false },
    { off: ["open"] },
    { off: ["read"] },
    { off: ["close"] },
  ]) {
    const { state, start } = mock()
    Object.assign(state, denied)
    await assert.rejects(start(), /denied/)
    assert.equal(state.started, 0)
  }
  const { api, state, ctx, start } = mock()
  assert.equal((await api.status({}, ctx)).kind, "gone")
  assert.equal(state.started, 0)
  await start()
  assert.equal(state.started, 1)
  assert.deepEqual(await api.status({}, ctx), {
    kind: "ended",
    output: "output",
    exitCode: 4,
  })
  state.off = ["read"]
  await assert.rejects(api.status({}, ctx), /denied/)
  state.off = ["close"]
  await assert.rejects(api.stop({}, ctx), /denied/)
  assert.equal(state.stopped, 0)
  state.off = []
  await api.stop({}, ctx)
  assert.equal(state.stopped, 1)
  assert.equal(state.started, 1)
})

test("pin refuses missing or repeated staging anchors", () => {
  patchTerminals((path, edits) => {
    for (const [anchor, replacement] of edits) {
      assert.throws(() => replaceOnce("", anchor, replacement, path))
      assert.throws(() =>
        replaceOnce(anchor + anchor, anchor, replacement, path)
      )
    }
  })
})
