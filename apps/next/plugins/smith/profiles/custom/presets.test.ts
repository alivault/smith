import assert from "node:assert/strict"
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import type { MachineId } from "@earendil-works/pi-roam/v1/environments"
import { decision, shell, type Policy } from "../policy.ts"
import { readProfiles } from "./file.ts"
import {
  decodePreset,
  deniedByPreset,
  parseProfiles,
  resolvePreset,
  type Preset,
} from "./presets.ts"

const build: Preset = {
  name: "no-publish",
  base: "builder",
  denyTools: ["write"],
  denyCommands: ["git push", "npm publish"],
}
const review = { name: "no-shell", base: "reviewer", denyTools: [shell] }
const config = (...presets: unknown[]) =>
  JSON.stringify({ version: 1, presets })

test("named restrictions are local snapshots, not references or chained presets", () => {
  const presets = parseProfiles(config(build, review))
  assert.deepEqual(presets, [build, { ...review, denyCommands: [] }])
  const chosen = resolvePreset(presets, build.name)
  presets[0]!.denyCommands.length = 0
  assert.deepEqual(chosen, build)
  assert.deepEqual(decodePreset(JSON.stringify(chosen)), build)
  for (const unknown of ["full", "builder", "missing", "../other", ""])
    assert.throws(() => resolvePreset(presets, unknown))
  assert.throws(() => decodePreset(config(build)))
  assert.throws(() => decodePreset(" ".repeat(16385)))
})

test("reject duplicate names and keys, inherited roles, unknown settings and ambiguous command rules", () => {
  for (const text of [
    config(build, build),
    config(
      ...Array.from({ length: 33 }, (_, i) => ({ ...build, name: `p${i}` }))
    ),
    config(build).replace('"base"', '"b\\u0061se":"reviewer","base"'),
    config(build).replace('"version":1', '"version":2'),
    config(build).replace('"version":1', '"version":1,"__proto__":{}'),
    config(build).replace('"version":1', '"version":1,"path":"/tmp/a"'),
    config(build) + " ".repeat(65536),
    "{}",
    "[]",
    "null",
    '{"private-content":',
  ])
    assert.throws(
      () => parseProfiles(text),
      /^Error: Invalid Smith profile preset configuration$/
    )
  for (const change of [
    ...[
      "full",
      "unbound",
      "builder",
      "read-only",
      "reviewer",
      "researcher",
      "../x",
      "B",
      "",
      "a".repeat(49),
    ].map((name) => ({ name })),
    ...["full", "other", "unbound", "no-shell"].map((base) => ({ base })),
    { add: ["write"] },
    { network: true },
    { allowTools: ["read"] },
    { folder: "/other" },
    { machine: "other" },
    { denyTools: [], denyCommands: [] },
    { denyTools: ["edit", "edit"] },
    { denyTools: ["invented"] },
    { denyTools: [shell] },
    { denyTools: "read" },
    { denyTools: null },
    ...[
      "",
      " ",
      "git | x",
      "rm -rf *",
      "x; echo",
      "a\nfoo",
      "/tmp/npm publish",
      "a".repeat(161),
    ].map((command) => ({ denyCommands: [command] })),
    { denyCommands: ["x", "x"] },
    { denyCommands: Array.from({ length: 33 }, (_, i) => `cmd${i}`) },
    { denyCommands: [1] },
  ]) {
    const bad = { ...build, ...change }
    assert.throws(() => parseProfiles(config(review, bad)))
    assert.throws(() => decodePreset(JSON.stringify(bad)))
  }
})

test("the custom gate only reduces the built-in direct set; delegated/nested calls cannot gain tools", () => {
  for (const base of [
    "builder",
    "read-only",
    "researcher",
    "reviewer",
  ] as const) {
    const policy: Policy = {
      mode: "restricted",
      binding: { folder: "/project", machine: "here" as MachineId, name: base },
    }
    const preset = decodePreset(
      JSON.stringify({ ...build, base, denyTools: ["read"] })
    )
    for (const tool of [
      "read",
      "edit",
      "write",
      "todo",
      "ask_user",
      "reply",
      shell,
      "bash",
      "job_start",
      "job_output",
      "job_stop",
      "job_list",
      "browser",
      "worktree_create",
      "codemode",
      "unknown",
    ]) {
      const denied = deniedByPreset(preset, tool, "git status")
      assert.equal(
        denied,
        decision(policy, tool, false) === "deny" || tool === "read",
        `${base}:${tool}`
      )
      assert.equal(decision(policy, tool, true), "deny")
    }
  }
  for (const tool of ["bash", "job_start", shell])
    assert.ok(
      deniedByPreset(
        {
          ...build,
          base: tool === shell ? "reviewer" : "builder",
          denyTools: ["bash"],
        },
        tool,
        "git status"
      )
    )
})

test("literal command prefixes block mistakes for foreground, background and offline shell calls", () => {
  for (const tool of ["bash", "job_start", shell]) {
    const preset: Preset =
      tool === shell ? { ...build, base: "researcher", denyTools: [] } : build
    for (const command of [
      undefined,
      {},
      "",
      "x".repeat(65537),
      "npm publish --tag test",
      "sudo -u user npm publish",
      "/usr/bin/env -i FOO=1 git push",
      "/bin/git push",
      "git -C dir -c x=y push origin test",
      "echo ok && env A=1 command /bin/npm publish",
      'true; git "push"',
      "true | git push",
      "echo ok\ngit push",
      `bash -c 'npm publish'`,
      "npm pu\\\nblish",
      "echo $(git push)",
    ])
      assert.ok(deniedByPreset(preset, tool, command), String(command))
    for (const command of [
      "git status",
      'echo "git push"',
      "git pushy",
      "pnpm publish",
      "npm publish-test",
      "npm run publish",
    ])
      assert.ok(!deniedByPreset(preset, tool, command), command)
  }
})

test("read only a private, bounded plain file in the data directory; changing it does not affect a locked snapshot", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "smith-profiles-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, "smith-profiles.json")
  const other = join(dir, "other")
  const write = (data: string | Buffer) =>
    writeFileSync(file, data, { mode: 0o600 })
  const read = () => readProfiles(dir)
  assert.deepEqual(read(), [])
  write(config(build))
  const snapshot = JSON.stringify(resolvePreset(read(), build.name))
  write(config({ ...build, denyCommands: [] }))
  assert.deepEqual(read()[0]?.denyCommands, [])
  assert.ok(deniedByPreset(decodePreset(snapshot), "bash", "npm publish"))
  chmodSync(file, 0o644)
  assert.throws(read)
  chmodSync(file, 0o400)
  assert.equal(read().length, 1)
  linkSync(file, other)
  assert.throws(read)
  unlinkSync(file)
  symlinkSync(other, file)
  assert.throws(read)
  unlinkSync(other)
  assert.throws(read)
  unlinkSync(file)
  mkdirSync(file)
  assert.throws(read)
  rmSync(file, { recursive: true })
  symlinkSync(dir, other)
  assert.throws(() => readProfiles(other))
  assert.throws(() => readProfiles("."))
  for (const content of [
    '{"secret-data":',
    config(build) + " ".repeat(65537),
    Buffer.from([0xff]),
  ]) {
    write(content)
    assert.throws(
      read,
      /^Error: Expected a valid, private, owner-only smith-profiles.json file$/
    )
  }
})
