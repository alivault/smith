import { strict as assert } from "node:assert"
import { test } from "node:test"
import { fileURLToPath } from "node:url"
import { runSandbox, sandboxPlan } from "./sandbox.ts"

const cwd = '/tmp/a folder "with quotes"'
const command = 'printf "%s" "$HOME"\n# --share-net'

test("only the sandbox receives the command; no host environment or shell startup", () => {
  for (const platform of ["linux", "darwin"]) {
    const plan = sandboxPlan(platform, "arm64", cwd, command)
    assert.deepEqual(plan.args.slice(-6), [
      "/bin/bash",
      "--noprofile",
      "--norc",
      "-c",
      "--",
      command,
    ])
    assert.ok(!plan.args.slice(0, -1).some((arg) => arg.includes(command)))
    assert.deepEqual(plan.env, {
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
      LANG: "C",
      HOME: "/nonexistent",
      GIT_OPTIONAL_LOCKS: "0",
      GIT_TERMINAL_PROMPT: "0",
    })
  }
})

test("Seatbelt denies by default and grants no host temp writes or networking", () => {
  const { file, args, filter } = sandboxPlan("darwin", "arm64", cwd, command)
  assert.equal(file, "/usr/bin/sandbox-exec")
  assert.equal(args[0], "-p")
  assert.match(args[1], /\(deny default\)/)
  assert.doesNotMatch(args[1], /network|mach-lookup|tmp|subpath/)
  assert.deepEqual(
    args[1].split("\n").filter((line) => line.includes("write")),
    ['(allow file-write* (literal "/dev/null"))']
  )
  assert.equal(filter, undefined)
})

test("bubblewrap isolates network and processes and restores only the requested temp folder read-only", () => {
  for (const arch of ["x64", "arm64"]) {
    const { file, args, filter } = sandboxPlan("linux", arch, cwd, command)
    assert.equal(file, "/usr/bin/bwrap")
    assert.deepEqual(args.slice(0, -6), [
      "--unshare-all",
      "--die-with-parent",
      "--new-session",
      "--cap-drop",
      "ALL",
      "--ro-bind",
      "/",
      "/",
      "--dev",
      "/dev",
      "--proc",
      "/proc",
      "--tmpfs",
      "/tmp",
      "--ro-bind",
      cwd,
      cwd,
      "--tmpfs",
      "/run",
      "--chdir",
      cwd,
      "--seccomp",
      "3",
      "--",
    ])
    assert.ok(filter)
    assert.equal(
      filter.readUInt32LE(12),
      arch === "x64" ? 0xc000003e : 0xc00000b7
    )
    assert.deepEqual(
      [6, 8, 10].map((i) => filter.readUInt32LE(i * 8 + 4)),
      arch === "x64" ? [41, 42, 425] : [198, 203, 425]
    )
  }
})

test("invalid requests and cancellation fail before launch", async () => {
  assert.throws(() => sandboxPlan("win32", "x64", cwd, command), /platform/)
  assert.throws(
    () => sandboxPlan("linux", "unknown", cwd, command),
    /architecture/
  )
  for (const bad of ["", "   ", "x\0y", "a".repeat(65537)])
    assert.throws(() => sandboxPlan("linux", "x64", cwd, bad), /command/)
  await assert.rejects(runSandbox(command, "."), /absolute/)
  await assert.rejects(
    runSandbox(command, fileURLToPath(import.meta.url)),
    /directory/
  )
  await assert.rejects(runSandbox(command, cwd, AbortSignal.abort()), {
    name: "AbortError",
  })
})
