#!/usr/bin/env node
/**
 * Start an isolated Smith for the iOS app, with a fake model.
 *
 *   node scripts/fake-smith.mjs [--port 3197] [--host 127.0.0.1] [--no-seed]
 *                               [--root $TMPDIR/smith-ios-XXXX]
 *
 * - A fake OpenAI-compatible model server answers each prompt: first a
 *   `bash` tool call (`ls`), then a markdown answer, streamed word by word.
 *   A prompt with "slow" streams slowly, so you can try Stop. A prompt with
 *   "think" streams a thinking block first. A prompt with "diagram" adds a
 *   Mermaid diagram to the answer. A prompt with "ask" (or "ask
 *   multi", "ask confirm", "ask form", "ask text") makes the agent ask you a
 *   question first (ask_user). No real model is used.
 * - Smith runs from this checkout (`apps/smith/bin/smith.mjs`; build the
 *   server first with `pnpm --filter @smith/server build`), with its own
 *   temporary data folder and Pi agent folder. It does not touch ~/.smith
 *   or ~/.pi.
 * - Two demo projects get a few agents (unless --no-seed).
 * - A third project, `pr-demo`, has a bare git remote and a fake GitHub
 *   (`fake-gh.mjs`, first on Smith's PATH): pull request #1 with review
 *   threads, and a pushed branch without a pull request. Other projects use
 *   the real gh.
 * - `--root` uses the folders of an earlier run again, with their agents
 *   (no new seed).
 * - It is a launcher, like `bin/smith.mjs`: when Smith restarts (Settings,
 *   Server, Restart), it exits with code 75, and this script starts it again.
 *
 * Stop it with Ctrl-C. The temporary folders stay in $TMPDIR/smith-ios-*.
 */
import { execFileSync, spawn } from "node:child_process"
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  writeFileSync,
} from "node:fs"
import { createServer } from "node:http"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const smithBin = resolve(here, "../../smith/bin/smith.mjs")
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 ? args[index + 1] : fallback
}
const port = Number(option("port", "3197"))
const host = option("host", "127.0.0.1")
const reuse = option("root", "")
const seed = !args.includes("--no-seed") && !reuse
if ([3141, 3142, 3150].includes(port)) {
  console.error("Do not use port 3141, 3142, or 3150.")
  process.exit(1)
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

// ---------------------------------------------------------------------------
// The fake model

/** Added to the answer of a prompt with "diagram". */
const DIAGRAM = `

The flow of a prompt:

\`\`\`mermaid
flowchart LR
  App[iOS app] -->|POST /api/prompt| Smith
  Smith --> Agent
  Agent -->|events| Smith
  Smith -->|SSE| App
\`\`\`
`

const ANSWER = `Here is what I found in the project.

## Summary

- **README.md** explains how to run the app.
- \`src/\` holds the code, and \`test/\` holds the tests.

\`\`\`ts
export function greet(name: string) {
  return \`Hello, \${name}!\`
}
\`\`\`

| File | Lines |
| --- | --- |
| README.md | 12 |
| src/index.ts | 48 |

See [the docs](https://smith.aliabbas.net) for more.`

function lastMessage(messages) {
  return messages[messages.length - 1] ?? {}
}

function textOf(message) {
  const content = message?.content
  if (typeof content === "string") return content
  if (Array.isArray(content))
    return content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("")
  return ""
}

function chunk(id, delta, finish = null) {
  return `data: ${JSON.stringify({
    id,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model: "fake",
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\n`
}

async function answer(request, response) {
  let body = ""
  for await (const part of request) body += part
  const payload = JSON.parse(body || "{}")
  const messages = payload.messages ?? []
  const last = lastMessage(messages)
  const userText = textOf(
    [...messages].reverse().find((message) => message.role === "user")
  )
  const slow = /slow/i.test(userText)
  const id = `chatcmpl-${Date.now()}`
  let closed = false
  response.on("close", () => (closed = true))
  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
  })
  const write = (text) => {
    if (!closed) response.write(text)
  }
  write(chunk(id, { role: "assistant", content: "" }))

  if (/think/i.test(userText) && last.role === "user") {
    for (const word of "Let me look at the files first, then answer.".split(
      " "
    )) {
      write(chunk(id, { reasoning_content: `${word} ` }))
      await sleep(40)
    }
  }

  // "call <tool> {json}" (several with ";;") makes the model call those
  // tools in turn, one per step, then answer.
  const directives = [
    ...userText.matchAll(/call ([a-z_]+) (\{.*?\})(?=\s*(?:;;|$))/gs),
  ]
  const lastUser = messages.map((message) => message.role).lastIndexOf("user")
  const done = messages
    .slice(lastUser + 1)
    .filter((message) => message.role === "tool").length
  if (directives.length > 0 && done < directives.length) {
    const [, name, json] = directives[done]
    await sleep(200)
    write(
      chunk(id, {
        tool_calls: [
          {
            index: 0,
            id: `call_${Date.now()}`,
            type: "function",
            function: { name, arguments: json },
          },
        ],
      })
    )
    write(chunk(id, {}, "tool_calls"))
    write("data: [DONE]\n\n")
    response.end()
    return
  }

  const ask = /\bask\b/i.test(userText)
  const asked = messages.some((message) =>
    (message.tool_calls ?? []).some(
      (call) => call.function?.name === "ask_user"
    )
  )
  if (ask && !asked) {
    const kind = /multi/i.test(userText)
      ? "multi"
      : /confirm/i.test(userText)
        ? "confirm"
        : /form/i.test(userText)
          ? "form"
          : /text/i.test(userText)
            ? "text"
            : "choice"
    const args = {
      question: "Which **database** should the app use?",
      kind,
      ...(kind === "choice" || kind === "multi"
        ? {
            options: [
              { label: "SQLite", description: "One file, no server" },
              { label: "Postgres", description: "A server, more features" },
              { label: "None", description: "Keep the data in memory" },
            ],
            allow_other: true,
          }
        : {}),
      ...(kind === "form"
        ? {
            fields: [
              { name: "name", label: "Project name", required: true },
              { name: "port", label: "Port", type: "number" },
              { name: "tests", label: "Add tests", type: "boolean" },
              {
                name: "db",
                label: "Database",
                type: "select",
                options: ["SQLite", "Postgres"],
              },
            ],
          }
        : {}),
    }
    write(
      chunk(id, {
        tool_calls: [
          {
            index: 0,
            id: `call_${Date.now()}`,
            type: "function",
            function: { name: "ask_user", arguments: JSON.stringify(args) },
          },
        ],
      })
    )
    write(chunk(id, {}, "tool_calls"))
  } else if (last.role === "user" && !/no tools/i.test(userText)) {
    await sleep(300)
    write(
      chunk(id, {
        tool_calls: [
          {
            index: 0,
            id: `call_${Date.now()}`,
            type: "function",
            function: {
              name: "bash",
              arguments: JSON.stringify({ command: "ls -la" }),
            },
          },
        ],
      })
    )
    write(chunk(id, {}, "tool_calls"))
  } else {
    const answer = /diagram/i.test(userText) ? `${ANSWER}${DIAGRAM}` : ANSWER
    const words = answer.split(/(?<=\s)/)
    for (const word of words) {
      if (closed) break
      write(chunk(id, { content: word }))
      await sleep(slow ? 400 : 25)
    }
    write(chunk(id, {}, "stop"))
  }
  write(
    `data: ${JSON.stringify({
      id,
      object: "chat.completion.chunk",
      choices: [],
      usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 },
    })}\n\n`
  )
  write("data: [DONE]\n\n")
  response.end()
}

const model = createServer((request, response) => {
  if (request.method === "POST" && request.url?.endsWith("/chat/completions")) {
    answer(request, response).catch((error) => {
      console.error("[fake model]", error)
      response.end()
    })
    return
  }
  if (request.url?.endsWith("/models")) {
    response.writeHead(200, { "content-type": "application/json" })
    response.end(JSON.stringify({ data: [{ id: "fake", object: "model" }] }))
    return
  }
  response.writeHead(404)
  response.end()
})
await new Promise((done) => model.listen(0, "127.0.0.1", done))
const modelPort = model.address().port

// ---------------------------------------------------------------------------
// Folders

const root = realpathSync(
  reuse ? resolve(reuse) : mkdtempSync(join(tmpdir(), "smith-ios-"))
)
const dataDir = join(root, "data")
const agentDir = join(root, "agent")
mkdirSync(dataDir, { recursive: true })
mkdirSync(agentDir, { recursive: true })
writeFileSync(
  join(agentDir, "models.json"),
  JSON.stringify(
    {
      providers: {
        fake: {
          name: "Fake",
          baseUrl: `http://127.0.0.1:${modelPort}/v1`,
          api: "openai-completions",
          apiKey: "fake",
          models: [
            {
              id: "fake",
              name: "Fake Model",
              reasoning: true,
              input: ["text", "image"],
              contextWindow: 128000,
              maxTokens: 4096,
            },
          ],
        },
      },
    },
    null,
    2
  )
)
writeFileSync(
  join(agentDir, "settings.json"),
  JSON.stringify({ defaultProvider: "fake", defaultModel: "fake" }, null, 2)
)
const projects = ["smith-demo", "website"].map((name) => {
  const dir = join(root, "projects", name)
  if (reuse) return dir
  mkdirSync(join(dir, "src"), { recursive: true })
  writeFileSync(join(dir, "README.md"), `# ${name}\n\nA demo project.\n`)
  writeFileSync(join(dir, "src/index.ts"), "export const answer = 42\n")
  return dir
})

// ---------------------------------------------------------------------------
// A fake GitHub for pr-demo

const remotesDir = join(root, "remotes")
const ghState = join(root, "fake-gh.json")
const binDir = join(root, "bin")
mkdirSync(binDir, { recursive: true })
let realGh = ""
try {
  realGh = execFileSync("which", ["gh"], { encoding: "utf8" }).trim()
} catch {
  // No gh: the fake answers pr-demo only.
}
writeFileSync(
  join(binDir, "gh"),
  `#!/bin/sh\nexec "${process.execPath}" "${join(here, "fake-gh.mjs")}" "$@"\n`
)
chmodSync(join(binDir, "gh"), 0o755)

const prDemo = join(root, "projects", "pr-demo")
if (!existsSync(prDemo)) {
  const bare = join(remotesDir, "pr-demo.git")
  mkdirSync(remotesDir, { recursive: true })
  const run = (cwd, ...gitArgs) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=iOS Tester",
        "-c",
        "user.email=ios@example.com",
        ...gitArgs,
      ],
      { cwd, stdio: "ignore" }
    )
  run(root, "init", "--quiet", "--bare", "--initial-branch=main", bare)
  mkdirSync(join(prDemo, "src"), { recursive: true })
  run(prDemo, "init", "--quiet", "--initial-branch=main")
  run(prDemo, "remote", "add", "origin", bare)
  writeFileSync(join(prDemo, "README.md"), "# pr-demo\n\nA cache.\n")
  writeFileSync(
    join(prDemo, "src/cache.ts"),
    "export const cache = new Map<string, string>()\n\nexport function get(key: string) {\n  return cache.get(key)\n}\n"
  )
  run(prDemo, "add", ".")
  run(prDemo, "commit", "--quiet", "-m", "Add the cache")
  run(prDemo, "push", "--quiet", "-u", "origin", "main")
  run(prDemo, "checkout", "--quiet", "-b", "feature/ttl")
  writeFileSync(
    join(prDemo, "src/cache.ts"),
    "export const cache = new Map<string, { value: string; at: number }>()\n\nexport function get(key: string, ttlMs = 60_000) {\n  const entry = cache.get(key)\n  if (!entry || Date.now() - entry.at > ttlMs) return undefined\n  return entry.value\n}\n"
  )
  run(prDemo, "commit", "--quiet", "-am", "Expire cache entries after a TTL")
  run(prDemo, "push", "--quiet", "-u", "origin", "feature/ttl")
  run(prDemo, "checkout", "--quiet", "main")
  run(prDemo, "checkout", "--quiet", "-b", "feature/docs")
  writeFileSync(
    join(prDemo, "README.md"),
    "# pr-demo\n\nA cache with a time to live.\n\n## Use\n\nCall `get(key)`.\n"
  )
  run(prDemo, "commit", "--quiet", "-am", "Document the cache")
  run(prDemo, "push", "--quiet", "-u", "origin", "feature/docs")
  run(bare, "update-ref", "refs/pull/1/head", "refs/heads/feature/ttl")
  const at = new Date(Date.now() - 3600_000).toISOString()
  const thread = (id, line, resolved, comments) => ({
    id,
    path: "src/cache.ts",
    line,
    isResolved: resolved,
    diffHunk:
      "@@ -1,5 +1,7 @@\n-export const cache = new Map<string, string>()\n+export const cache = new Map<string, { value: string; at: number }>()\n \n-export function get(key: string) {\n-  return cache.get(key)\n+export function get(key: string, ttlMs = 60_000) {\n+  const entry = cache.get(key)\n+  if (!entry || Date.now() - entry.at > ttlMs) return undefined",
    comments: comments.map(([author, body], index) => ({
      id: `${id}_c${index}`,
      author,
      body,
      createdAt: at,
    })),
  })
  writeFileSync(
    ghState,
    JSON.stringify(
      {
        prs: [
          {
            number: 1,
            title: "Expire cache entries after a TTL",
            body: "Entries older than the TTL are treated as missing.\n\n- `get()` takes `ttlMs`\n- The default is one minute",
            state: "OPEN",
            isDraft: false,
            author: "octo-reviewer",
            headRefName: "feature/ttl",
            baseRefName: "main",
            createdAt: at,
            updatedAt: at,
            comments: [
              {
                id: "IC_1",
                author: { login: "octo-reviewer" },
                body: "Ready for a look.",
                createdAt: at,
                url: "",
              },
            ],
            reviews: [],
            threads: [
              thread("PRRT_kwDOfake001", 4, false, [
                [
                  "octo-reviewer",
                  "Should a missing entry and an expired entry look the same to the caller?",
                ],
              ]),
              thread("PRRT_kwDOfake002", 1, true, [
                ["octo-reviewer", "Store the time with the value."],
                ["ios-tester", "Done."],
              ]),
            ],
          },
        ],
      },
      null,
      2
    )
  )
}
if (!projects.includes(prDemo)) projects.push(prDemo)

// ---------------------------------------------------------------------------
// Smith

/** The exit code that asks a launcher to start Smith again. */
const RESTART_EXIT_CODE = 75
let smith
function startSmith() {
  smith = spawn(
    process.execPath,
    [
      smithBin,
      "serve",
      "--port",
      String(port),
      "--host",
      host,
      "--data-dir",
      dataDir,
      "--no-open",
      "--no-pty-host",
    ],
    {
      stdio: ["ignore", "inherit", "inherit"],
      env: {
        ...process.env,
        PI_CODING_AGENT_DIR: agentDir,
        SMITH_HOME: dataDir,
        SMITH_SUPERVISED: "1",
        PATH: `${binDir}:${process.env.PATH ?? ""}`,
        FAKE_GH_REMOTES: remotesDir,
        FAKE_GH_STATE: ghState,
        REAL_GH: realGh,
      },
    }
  )
  smith.on("exit", (code) => {
    if (code === RESTART_EXIT_CODE) {
      console.log("[fake-smith] Smith restarts")
      startSmith()
      return
    }
    console.log(`[fake-smith] Smith exited with ${code}`)
    process.exit(code ?? 0)
  })
}
startSmith()
const stop = () => {
  smith.kill("SIGTERM")
  model.close()
  setTimeout(() => process.exit(0), 500)
}
process.on("SIGINT", stop)
process.on("SIGTERM", stop)

const url = `http://127.0.0.1:${port}`
for (let attempt = 0; attempt < 120; attempt += 1) {
  const ok = await fetch(`${url}/api/system/health`)
    .then((response) => response.ok)
    .catch(() => false)
  if (ok) break
  await sleep(500)
}

async function post(path, body) {
  const response = await fetch(`${url}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  return response.json()
}

async function waitIdle() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const index = await fetch(
      `${url}/api/project-agents-indexes?${projects.map((p) => `project=${encodeURIComponent(p)}`).join("&")}`
    ).then((response) => response.json())
    const busy = Object.values(index.projectIndexes ?? {}).some((project) =>
      project.agents.some((agent) => agent.streaming)
    )
    if (!busy) return
    await sleep(250)
  }
}

if (seed) {
  const prompts = [
    [projects[0], "Explain the layout of this project"],
    [projects[0], "Think about how to add a test for greet()"],
    [projects[1], "Summarize the README"],
  ]
  for (const [cwd, message] of prompts) {
    const context = `seed-${Math.random().toString(36).slice(2)}`
    const key = `draft:${cwd}`
    await post(`/api/agent/new?context=${context}`, { cwd })
    await post(
      `/api/prompt?context=${context}&agentKey=${encodeURIComponent(key)}`,
      { message, draftCwd: cwd }
    )
    await waitIdle()
  }
  // A long conversation (30 turns), to test how an agent opens.
  {
    const cwd = projects[0]
    const context = `seed-${Math.random().toString(36).slice(2)}`
    await post(`/api/agent/new?context=${context}`, { cwd })
    const first = await post(
      `/api/prompt?context=${context}&agentKey=${encodeURIComponent(`draft:${cwd}`)}`,
      { message: "Long conversation, part 1", draftCwd: cwd }
    )
    await waitIdle()
    for (let part = 2; part <= 30; part += 1) {
      await post(
        `/api/prompt?context=${context}&agent=${encodeURIComponent(first.agentPath)}`,
        { message: `Long conversation, part ${part}` }
      )
      await waitIdle()
    }
  }
}

console.log(`
[fake-smith] Smith:    ${url}
[fake-smith] root:     ${root}
[fake-smith] data:     ${dataDir}
[fake-smith] projects: ${projects.join(", ")}
[fake-smith] ready`)
