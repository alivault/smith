import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdir, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"

export type Summary = {
  id: string
  cwd: string
  noProject?: true
  main?: true
  title: string
}

export type Index = { totalCount: number; cursor: string; agents: Summary[] }

export type State = {
  type: string
  agentId?: string
  agentKey?: string
  project?: string
  streaming?: boolean
  draft?: boolean
}

type ChatMessage = { role: string; content: unknown }

function textOf(content: unknown) {
  if (typeof content === "string") return content
  return (content as Array<{ text?: string }>)
    .map((part) => part.text ?? "")
    .join("")
}

export async function startModel(agentDir: string) {
  const prompts: string[] = []
  const server = createServer((request, response) => {
    let raw = ""
    request.on("data", (chunk) => (raw += chunk))
    request.on("end", () => {
      const body = JSON.parse(raw) as {
        messages: ChatMessage[]
        tools?: unknown[]
      }
      const system = body.messages.find(({ role }) =>
        ["system", "developer"].includes(role)
      )
      if (body.tools?.length) prompts.push(textOf(system?.content ?? ""))
      const last = body.messages.at(-1)!
      const text = last.role === "user" ? textOf(last.content) : ""
      const [, name, rest] = /^(RUN|SPAWN): (.*)/s.exec(text) ?? []
      const chunk = (delta: unknown, finish: string | null) =>
        response.write(
          `data: ${JSON.stringify({
            id: "c",
            object: "chat.completion.chunk",
            created: 1,
            model: "fake",
            choices: [{ index: 0, delta, finish_reason: finish }],
          })}\n\n`
        )
      const call =
        body.tools?.length && name
          ? name === "RUN"
            ? { name: "bash", arguments: { command: rest } }
            : {
                name: "spawn_subagent",
                arguments: { goal: rest, name: "Helper", worktree: true },
              }
          : undefined
      response.writeHead(200, { "content-type": "text/event-stream" })
      if (call)
        chunk(
          {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: `call_${prompts.length}`,
                type: "function",
                function: {
                  name: call.name,
                  arguments: JSON.stringify(call.arguments),
                },
              },
            ],
          },
          null
        )
      else chunk({ role: "assistant", content: "Done." }, null)
      chunk({}, call ? "tool_calls" : "stop")
      response.end("data: [DONE]\n\n")
    })
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const { port } = server.address() as AddressInfo
  await mkdir(agentDir, { recursive: true })
  await writeFile(join(agentDir, "AGENTS.md"), "Always answer in rhymes.")
  await writeFile(
    join(agentDir, "models.json"),
    JSON.stringify({
      providers: {
        fake: {
          baseUrl: `http://127.0.0.1:${port}/v1`,
          api: "openai-completions",
          apiKey: "test",
          models: [{ id: "fake", name: "Fake", input: ["text"] }],
        },
      },
    })
  )
  return { prompts, close: () => server.close() }
}

export async function startSmith(data: string) {
  const child = spawn(
    process.execPath,
    [
      "dist/smith-server.mjs",
      "serve",
      "--port",
      "0",
      "--data-dir",
      data,
      "--web-dir",
      "none",
    ],
    {
      env: { ...process.env, PI_CODING_AGENT_DIR: join(data, "agent") },
      stdio: ["ignore", "pipe", "pipe"],
    }
  )
  let log = ""
  const url = await new Promise<string>((done, fail) => {
    const read = (chunk: Buffer) => {
      log += chunk.toString()
      const found = /http:\/\/127\.0\.0\.1:\d+/.exec(log)
      if (found) done(found[0])
    }
    child.stdout.on("data", read)
    child.stderr.on("data", read)
    child.once("exit", () => fail(new Error(log)))
  })
  const exited = new Promise<void>((done) => child.once("exit", () => done()))
  const call = async <T>(path: string, body?: unknown) => {
    const response = await fetch(`${url}${path}`, {
      ...(body === undefined
        ? {}
        : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
    })
    const text = await response.text()
    assert.equal(response.status, 200, `${path}: ${text}\n${log}`)
    return JSON.parse(text) as T
  }
  const abort = new AbortController()
  const listeners = new Set<(event: State) => void>()
  const seen: State[] = []
  void (async () => {
    const response = await fetch(`${url}/events?context=web`, {
      signal: abort.signal,
    })
    const decoder = new TextDecoder()
    let buffer = ""
    for await (const chunk of response.body!) {
      buffer += decoder.decode(chunk as Uint8Array, { stream: true })
      const blocks = buffer.split("\n\n")
      buffer = blocks.pop() ?? ""
      for (const block of blocks) {
        const line = block.split("\n").find((part) => part.startsWith("data: "))
        if (!line) continue
        const event = JSON.parse(line.slice(6)) as State
        seen.push(event)
        for (const listener of listeners) listener(event)
      }
    }
  })().catch(() => undefined)
  const event = (matches: (event: State) => boolean, from = 0) =>
    new Promise<State>((done, fail) => {
      const timer = setTimeout(
        () =>
          fail(
            new Error(
              `No event came\n${log}\n${seen
                .slice(-12)
                .map((item) => JSON.stringify(item).slice(0, 300))
                .join("\n")}`
            )
          ),
        20_000
      )
      const check = (candidate: State) => {
        if (!matches(candidate)) return
        clearTimeout(timer)
        listeners.delete(check)
        done(candidate)
      }
      listeners.add(check)
      for (const candidate of seen.slice(from)) check(candidate)
    })
  const index = (project = "no-project") =>
    call<Index>(
      `/api/project-agents-index?project=${encodeURIComponent(project)}`
    )
  const prompt = async (
    message: string,
    options: { agent?: string; draftCwd?: string; mainAgent?: boolean } = {}
  ) => {
    const from = seen.length
    const { agentId } = await call<{ agentId: string }>(
      `/api/prompt?context=web${options.agent ? `&agent=${options.agent}` : ""}`,
      {
        message,
        ...(options.draftCwd ? { draftCwd: options.draftCwd } : {}),
        ...(options.mainAgent ? { mainAgent: true } : {}),
      }
    )
    await event(
      (candidate) =>
        candidate.type === "agent_done" && candidate.agentId === agentId,
      from
    )
    return agentId
  }
  return {
    call,
    event,
    index,
    prompt,
    seen,
    stop: async () => {
      abort.abort()
      child.kill("SIGTERM")
      await exited
    },
  }
}
