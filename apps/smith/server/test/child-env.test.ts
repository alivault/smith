/**
 * The user's commands (bash calls, jobs, terminal tabs) get the login
 * shell's PATH and none of the launcher's variables; jobs get the shell
 * prefix and the job markers. Each test file runs in its own process, so
 * this file sets up the environment of a server that pnpm started.
 */
import assert from "node:assert/strict"
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"

import { createSmithCodingTools } from "../src/core/coding-tools.ts"
import {
  childEnvironment,
  resetLoginPath,
  resolveLoginPath,
  withoutLauncherDirs,
} from "../src/services/child-env.ts"
import { Terminals } from "../src/services/terminal.ts"
import {
  ctx,
  lastToolResult,
  openHarness,
  tempDir,
  TEST_MODEL,
} from "./support.ts"

const FAKE_LOGIN_PATH = "/fake/login/bin:/usr/bin:/bin"

const root = await tempDir()
// A fake login shell: it prints a known PATH, whatever the real profile is.
const fakeShell = join(root, "fake-shell")
await writeFile(
  fakeShell,
  `#!/bin/sh\nprintf 'motd from a profile\\n__SMITH_LOGIN_PATH__=%s\\n' '${FAKE_LOGIN_PATH}'\n`
)
await chmod(fakeShell, 0o755)
// A login shell that never answers.
const slowShell = join(root, "slow-shell")
await writeFile(slowShell, "#!/bin/sh\nexec sleep 30\n")
await chmod(slowShell, 0o755)

// The server as pnpm starts it: launcher variables and its own PATH folders.
const extraDir = join(root, "smith", "node_modules", ".bin")
await mkdir(extraDir, { recursive: true })
const launcher: Record<string, string> = {
  NODE: process.execPath,
  npm_node_execpath: process.execPath,
  npm_config_user_agent: "pnpm/10.0.0 npm/? node/v99",
  npm_package_name: "@alivault/smith",
  npm_lifecycle_event: "start",
  INIT_CWD: root,
  PNPM_SCRIPT_SRC_DIR: root,
  VP_PATH_INJECTED_TOOLS: "node",
  SMITH_JOB: "1",
}
Object.assign(process.env, launcher)
process.env.PATH = `${extraDir}:${process.env.PATH ?? ""}`
process.env.SHELL = fakeShell
// Jobs and tabs run /bin/sh, not the real login shell of this account.
process.env.SMITH_TERMINAL_SHELL = "/bin/sh"
resetLoginPath()

/** `env` output as a map. */
function parseEnv(text: string) {
  const env = new Map<string, string>()
  for (const line of text.split(/\r?\n/)) {
    const index = line.indexOf("=")
    if (index > 0) env.set(line.slice(0, index), line.slice(index + 1))
  }
  return env
}

function assertClean(env: Map<string, string>, where: string) {
  for (const key of Object.keys(launcher))
    // A job sets its own SMITH_JOB (checked by the job test).
    if (!(where === "job" && key === "SMITH_JOB"))
      assert.equal(env.get(key), undefined, `${where} has no ${key}`)
  const path = env.get("PATH") ?? ""
  assert.ok(path.includes("/fake/login/bin"), `${where} PATH: ${path}`)
  assert.ok(!path.includes(extraDir), `${where} PATH has no extra folder`)
}

function waitFor(check: () => boolean | Promise<boolean>, ms = 10_000) {
  return new Promise<void>((resolve, reject) => {
    const started = Date.now()
    const timer = setInterval(() => {
      void Promise.resolve(check()).then((ok) => {
        if (ok) {
          clearInterval(timer)
          resolve()
        } else if (Date.now() - started > ms) {
          clearInterval(timer)
          reject(new Error("Timed out"))
        }
      })
    }, 25)
  })
}

async function readWhenDone(file: string) {
  let text = ""
  await waitFor(async () => {
    text = await readFile(file, "utf8").catch(() => "")
    return text.includes("END")
  })
  return text
}

void test("the login PATH comes from the login shell, after its other output", async () => {
  assert.equal(await resolveLoginPath({ shell: fakeShell }), FAKE_LOGIN_PATH)
})

void test("a login shell that does not answer falls back to the server's PATH", async () => {
  const started = Date.now()
  const path = await resolveLoginPath({
    shell: slowShell,
    timeoutMs: 300,
    fallback: `${extraDir}:/pnpm/dist/node-gyp-bin:/opt/tools/bin:/usr/bin`,
  })
  assert.ok(Date.now() - started < 5000)
  // Without the package manager's folders.
  assert.equal(path, "/opt/tools/bin:/usr/bin")
  assert.equal(
    await resolveLoginPath({ shell: join(root, "no-such-shell") }),
    withoutLauncherDirs(process.env.PATH ?? "")
  )
})

void test("the child environment has no launcher variables and the login PATH", async () => {
  const env = await childEnvironment()
  assertClean(new Map(Object.entries(env)), "childEnvironment")
  assert.ok(env.PATH?.startsWith(FAKE_LOGIN_PATH))
  assert.equal(env.HOME, process.env.HOME)
})

void test("a bash call gets the clean environment", async () => {
  const dir = await tempDir()
  let result = ""
  let step = 0
  const harness = await openHarness(
    join(dir, "db.sqlite"),
    [createSmithCodingTools({ shellPrefix: () => "set -u" })],
    (messages) => {
      step += 1
      if (step === 1)
        return { tools: [{ name: "bash", arguments: { command: "env" } }] }
      result = lastToolResult(messages) ?? ""
      return { text: "done" }
    },
    dir
  )
  try {
    const conversation = await harness.createConversation(
      { ownership: { kind: "ownerless" }, agent: { model: TEST_MODEL } },
      ctx
    )
    await (
      await conversation.submit({ type: "input", content: "run" }, ctx)
    ).wait(ctx)
  } finally {
    await harness.close(ctx)
  }
  const env = parseEnv(result)
  assertClean(env, "bash call")
  assert.equal(env.get("GIT_TERMINAL_PROMPT"), "0")
})

void test("a job gets the prefix, read at each spawn, and the job markers", async () => {
  let prefix = "export SMITH_TEST_PREFIX=one"
  const terminals = new Terminals({ commandPrefix: () => prefix })
  try {
    const run = async (jobId: string, command: string) => {
      let exit: number | undefined
      await terminals.spawnJob(
        jobId,
        command,
        root,
        {
          onOutput: () => undefined,
          onExit: (end) => {
            exit = end.exitCode
          },
        },
        { agentId: "agent-42" }
      )
      await waitFor(() => exit !== undefined)
      return exit
    }
    const first = join(root, "job-1.env")
    assert.equal(
      await run("jenv1", `env > '${first}'; echo END >> '${first}'`),
      0
    )
    const env = parseEnv(await readWhenDone(first))
    assertClean(env, "job")
    assert.equal(env.get("SMITH_TEST_PREFIX"), "one")
    assert.equal(env.get("SMITH_JOB"), "1")
    assert.equal(env.get("SMITH_AGENT_ID"), "agent-42")

    // A changed setting applies to the next job, without a restart.
    prefix = "set -u; export SMITH_TEST_PREFIX=two"
    const second = join(root, "job-2.env")
    assert.equal(
      await run("jenv2", `env > '${second}'; echo END >> '${second}'`),
      0
    )
    assert.equal(
      parseEnv(await readWhenDone(second)).get("SMITH_TEST_PREFIX"),
      "two"
    )

    // The job's exit code is the command's, after the prefix; set -u works.
    assert.equal(await run("jexit", "exit 7"), 7)
    assert.notEqual(await run("junset", 'echo "$NOT_SET_ANYWHERE"'), 0)
  } finally {
    terminals.shutdown()
  }
})

void test("a user's terminal tab gets the clean environment, without the job markers", async () => {
  const terminals = new Terminals({ commandPrefix: () => "export X=prefix" })
  try {
    const created = await terminals.create("scope", root, "tab", 80, 24)
    const file = join(root, "tab.env")
    terminals.write(
      "scope",
      created.id,
      `env > '${file}'; echo END >> '${file}'\r`,
      1
    )
    const env = parseEnv(await readWhenDone(file))
    assertClean(env, "terminal tab")
    assert.equal(env.get("SMITH_JOB"), undefined)
    assert.equal(env.get("SMITH_AGENT_ID"), undefined)
    assert.equal(env.get("X"), undefined, "a tab gets no prefix")
    assert.equal(env.get("TERM_PROGRAM"), "Smith")
  } finally {
    terminals.shutdown()
  }
})
