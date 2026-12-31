import { execFile, execFileSync, spawn } from "node:child_process"
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { delimiter, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

import { startModel } from "./model.mjs"
import { EARLIER, SYNC_AGENT } from "./script.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const appDir = resolve(here, "../../..")
const smithBin = join(appDir, "bin/smith.mjs")
const runFile = promisify(execFile)
const HOUR = 3_600_000
const DEV_PORT = 4173
const HIDDEN_PLUGINS = ["todo", "scratchpad", "timers"]

export const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

export function freePort() {
  return new Promise((done, reject) => {
    const server = createServer()
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address()
      server.close(() => done(port))
    })
  })
}

const SLOW_NOW = `tour_start=$((TOUR_CLOCK_START / 1000))
tour_now=$((tour_start + ($(date +%s) - tour_start) / TOUR_CLOCK_SLOW))`
const COMMIT_DATES = `${SLOW_NOW}
export GIT_AUTHOR_DATE="@$tour_now +0000" GIT_COMMITTER_DATE="@$tour_now +0000"`

const HISTORY = [
  [30, "Start skylight"],
  [21, "Dev server that reloads the page"],
  [6, "Show the local time"],
]

function commit(dir, hoursAgo, message, files = ["-A"]) {
  const date = new Date(Date.now() - hoursAgo * HOUR).toISOString()
  const env = {
    ...process.env,
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  }
  const git = (...args) => execFileSync("git", args, { cwd: dir, env })
  git("add", ...files)
  git("commit", "-qm", message)
}

function createProject(name, dir) {
  const source = join(here, "projects", name)
  cpSync(name === "skylight" ? join(source, "base") : source, dir, {
    recursive: true,
  })
  writeFileSync(join(dir, ".gitignore"), "looks\n")
  const git = (...args) => execFileSync("git", args, { cwd: dir })
  git("init", "-q", "-b", "main")
  git("config", "user.name", "Sam")
  git("config", "user.email", "sam@skylight.example")
  if (name !== "skylight") return commit(dir, 40, `Start ${name}`)
  commit(dir, HISTORY[0][0], HISTORY[0][1], [
    "README.md",
    "AGENTS.md",
    ".gitignore",
  ])
  commit(dir, HISTORY[1][0], HISTORY[1][1], [
    "server.mjs",
    "package.json",
    "tools",
  ])
  commit(dir, HISTORY[2][0], HISTORY[2][1])
}

function createGitWithSlowClock(root) {
  const dir = join(root, "bin")
  const git = execFileSync("sh", ["-c", "command -v git"], {
    encoding: "utf8",
  }).trim()
  mkdirSync(dir)
  writeFileSync(
    join(dir, "git"),
    `#!/bin/sh
${SLOW_NOW}
export GIT_TEST_DATE_NOW=$tour_now
exec ${git} "$@"
`,
    { mode: 0o755 }
  )
  return dir
}

function createAgentDir(dir, modelUrl) {
  mkdirSync(dir, { recursive: true })
  const model = (id, name, contextWindow) => ({
    id,
    name,
    contextWindow,
    maxTokens: 64_000,
    reasoning: true,
    input: ["text", "image"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  })
  const provider = (models) => ({
    baseUrl: modelUrl,
    api: "openai-completions",
    apiKey: "demo",
    models,
  })
  writeFileSync(
    join(dir, "models.json"),
    JSON.stringify({
      providers: {
        anthropic: provider([
          model("claude-opus-5-6", "Claude Opus 5.6", 1_000_000),
        ]),
        openai: provider([model("gpt-6.3-astra", "GPT-6.3 Astra", 400_000)]),
        google: provider([model("gemini-4-neon", "Gemini 4 Neon", 1_000_000)]),
        deepseek: provider([
          model("deepseek-v4-pro", "DeepSeek V4 Pro", 1_000_000),
        ]),
      },
    })
  )
  writeFileSync(
    join(dir, "settings.json"),
    JSON.stringify({
      defaultProvider: "anthropic",
      defaultModel: "claude-opus-5-6",
      defaultThinkingLevel: "medium",
      shellCommandPrefix: COMMIT_DATES,
    })
  )
}

async function startSmith({ root, port, clock, env }) {
  const child = spawn(
    process.execPath,
    [
      smithBin,
      "serve",
      "--port",
      String(port),
      "--data-dir",
      join(root, "data"),
      "--no-open",
      "--no-pty-host",
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...cleanEnv(),
        ...env,
        PI_CODING_AGENT_DIR: join(root, "agent"),
        NODE_OPTIONS: `--import=${join(here, "clock.mjs")}`,
        TOUR_CLOCK_START: String(clock.start),
        TOUR_CLOCK_SLOW: String(clock.slow),
        TOUR_CLOCK_SHIFT: String(clock.shift ?? 0),
      },
    }
  )
  let log = ""
  child.stdout.on("data", (chunk) => (log += chunk))
  child.stderr.on("data", (chunk) => (log += chunk))
  const url = `http://127.0.0.1:${port}`
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Smith stopped:\n${log}`)
    const ok = await fetch(`${url}/api/system/health`)
      .then((response) => response.ok)
      .catch(() => false)
    if (ok) return { url, child, log: () => log }
    await sleep(250)
  }
  throw new Error(`Smith did not start:\n${log}`)
}

async function stopSmith({ child }) {
  if (child.exitCode !== null) return
  const ended = new Promise((done) => child.once("exit", done))
  child.kill("SIGTERM")
  await ended
}

function cleanEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("SMITH_"))
  )
}

export async function post(url, path, body) {
  const response = await fetch(`${url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${path}: ${await response.text()}`)
  return response.json()
}

export async function listAgents(url) {
  const response = await fetch(`${url}/api/machine/agents`)
  return (await response.json()).agents ?? []
}

function startAgent(url, root, { project, goal, name }, wait) {
  const args = [
    smithBin,
    "agent",
    "start",
    join(root, project),
    goal,
    "--name",
    name,
    "--url",
    url,
    "--json",
  ]
  return runFile(process.execPath, wait ? [...args, "--wait"] : args, {
    env: cleanEnv(),
    timeout: 30_000,
  })
}

export async function startDemo({ root, slow, looksDir }) {
  rmSync(root, { recursive: true, force: true })
  mkdirSync(root, { recursive: true })
  for (const name of ["skylight", "fieldnotes", "tidewater"])
    createProject(name, join(root, name))
  const model = await startModel(slow)
  createAgentDir(join(root, "agent"), model.url)
  const port = await freePort()
  const env = {
    LOOKS_DIR: looksDir,
    PORT: String(DEV_PORT),
    PATH: `${createGitWithSlowClock(root)}${delimiter}${process.env.PATH}`,
  }

  for (const agent of EARLIER) {
    const clock = { start: Date.now(), slow: 1, shift: -agent.hoursAgo * HOUR }
    const smith = await startSmith({ root, port, clock, env })
    for (const id of HIDDEN_PLUGINS)
      await post(smith.url, `/api/plugins/${id}/enabled`, { enabled: false })
    await post(smith.url, "/api/settings/agent", { compactAtTokens: 400_000 })
    await startAgent(smith.url, root, agent, true)
    const { id } = (await listAgents(smith.url)).find(
      ({ name, title }) => (name ?? title) === agent.name
    )
    if (!agent.unread)
      await post(smith.url, "/api/agent/read-state", {
        path: `smith:${id}`,
        unread: false,
      })
    if (agent.pinned)
      await post(smith.url, "/api/sidebar-state", {
        pinnedAgentKeys: [`path:smith:${id}`],
      })
    await stopSmith(smith)
  }

  const clock = { start: Date.now(), slow }
  const smith = await startSmith({ root, port, clock, env })
  await startAgent(smith.url, root, SYNC_AGENT, false)
  return {
    url: smith.url,
    clock,
    model,
    log: smith.log,
    async stop() {
      await stopSmith(smith)
      model.stop()
    },
  }
}
