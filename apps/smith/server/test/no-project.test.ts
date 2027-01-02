import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import {
  mkdir,
  readdir,
  readFile,
  realpath,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { test } from "node:test"

import { PrivateFolders } from "../src/core/no-project.ts"
import { SidebarState } from "../src/core/sidebar-state.ts"
import { tempDir } from "./support.ts"

type Summary = { id: string; cwd: string; noProject?: true; title: string }

type Index = { totalCount: number; cursor: string; agents: Summary[] }

type State = {
  type: string
  agentId?: string
  agentKey?: string
  project?: string
  streaming?: boolean
  draft?: boolean
}

type ChatMessage = { role: string; content: unknown }

const NONE = "no-project"

function textOf(content: unknown) {
  if (typeof content === "string") return content
  return (content as Array<{ text?: string }>)
    .map((part) => part.text ?? "")
    .join("")
}

async function startModel(agentDir: string) {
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

async function startSmith(data: string) {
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
  const index = () => call<Index>(`/api/project-agents-index?project=${NONE}`)
  const prompt = async (
    message: string,
    options: { agent?: string; draftCwd?: string } = {}
  ) => {
    const from = seen.length
    const { agentId } = await call<{ agentId: string }>(
      `/api/prompt?context=web${options.agent ? `&agent=${options.agent}` : ""}`,
      { message, ...(options.draftCwd ? { draftCwd: options.draftCwd } : {}) }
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

void test("an agent without a project lives in its own folder", async () => {
  const data = await realpath(await tempDir("smith-no-project-"))
  const project = join(data, "code", "shop")
  await mkdir(project, { recursive: true })
  const model = await startModel(join(data, "agent"))
  const folder = (id: string) => join(data, NONE, id.slice(1))
  let smith = await startSmith(data)
  try {
    const { call, index, prompt } = smith
    const draft = await call<{ agentKey: string; cwd: string }>(
      "/api/agent/new?context=web",
      { cwd: NONE }
    )
    assert.deepEqual(draft, {
      ok: true,
      draft: true,
      agentKey: `draft:${NONE}`,
      cwd: NONE,
    })
    const files = await call<{ paths: string[] }>(
      `/api/files/tree?context=web&cwd=${NONE}`
    )
    assert.deepEqual(files.paths, [])
    const before = await index()
    assert.equal(before.totalCount, 0)

    const first = await prompt("RUN: echo one > note.txt", { draftCwd: NONE })
    const second = await prompt("Hello", {
      draftCwd: NONE,
      ...(await call("/api/agent/new?context=web", { cwd: NONE })),
    })
    assert.notEqual(first, second)
    assert.equal(
      await readFile(join(folder(first), "note.txt"), "utf8"),
      "one\n"
    )
    assert.deepEqual(await readdir(folder(second)), [])

    const system = model.prompts[0]!
    assert.match(system, /You have no project; this folder is your own place/)
    assert.ok(system.includes(folder(first)))
    assert.match(system, /Always answer in rhymes/)

    const changes = await call<{
      lists: Record<string, { changed?: Summary[] }>
    }>(
      `/api/project-agents-indexes?project=${NONE}&since=${encodeURIComponent(before.cursor)}`
    )
    assert.deepEqual(
      changes.lists[NONE]!.changed?.map(({ id, noProject, cwd }) => ({
        id,
        noProject,
        cwd,
      })),
      [second, first].map((id) => ({ id, noProject: true, cwd: folder(id) }))
    )

    const list = (await smith.event((event) => {
      const { type, projectStates } = event as State & {
        projectStates?: Array<{ path: string; totalCount: number }>
      }
      return (
        type === "agents" &&
        Boolean(
          projectStates?.some(
            ({ path, totalCount }) => path === NONE && totalCount === 2
          )
        )
      )
    })) as State & { projects: string[] }
    assert.deepEqual(list.projects, [])

    const summary = await call<{
      projects: string[]
      agents: Array<{ id: string; project: string; cwd: string }>
    }>("/api/machine/summary")
    assert.deepEqual(summary.projects, [])
    assert.deepEqual(
      summary.agents.map(({ id, project: place }) => [id, place]),
      [
        [second, NONE],
        [first, NONE],
      ]
    )

    await call("/api/sidebar-state", { clientId: "old", projects: [NONE] })
    assert.deepEqual(
      (await call<{ projects: string[] }>("/api/sidebar-state")).projects,
      []
    )

    const tree = await call<{
      nodes: Array<{ entry: { id: string; message?: { role: string } } }>
    }>(`/api/agent/tree?agent=${first}`)
    const question = tree.nodes.find(
      ({ entry }) => entry.message?.role === "user"
    )!
    const edited = (
      await call<{ agentId: string }>(
        `/api/agent/tree?context=web&agent=${first}`,
        { targetId: question.entry.id, clientEditor: true }
      )
    ).agentId
    assert.notEqual(edited, first)
    await prompt("RUN: cat note.txt > copy.txt", { agent: edited })
    assert.equal(
      await readFile(join(folder(first), "copy.txt"), "utf8"),
      "one\n"
    )
    const byId = async (id: string) =>
      (await index()).agents.find((agent) => agent.id === id)
    assert.equal((await byId(edited))?.cwd, folder(first))
    assert.equal((await byId(edited))?.noProject, true)

    const { agentId: cloned } = await call<{ agentId: string }>(
      `/api/agent/clone?context=web&agent=${edited}`,
      {}
    )
    assert.equal((await byId(cloned))?.cwd, folder(cloned))
    await prompt("RUN: echo two > note.txt", { agent: cloned })
    assert.equal(
      await readFile(join(folder(cloned), "note.txt"), "utf8"),
      "two\n"
    )
    assert.equal(
      await readFile(join(folder(first), "note.txt"), "utf8"),
      "one\n"
    )

    const forkTree = await call<{
      messages: Array<{ entryId: string }>
    }>(`/api/agent/fork?agent=${cloned}`)
    const { agentId: forked } = await call<{ agentId: string }>(
      `/api/agent/fork?context=web&agent=${cloned}`,
      { entryId: forkTree.messages.at(-1)!.entryId }
    )
    assert.equal((await byId(forked))?.noProject, true)
    assert.equal((await byId(forked))?.cwd, folder(forked))

    await prompt("SPAWN: Say hello", { agent: second })
    const helper = (await index()).agents.find(
      ({ title }) => title === "Helper"
    )
    assert.ok(helper)
    assert.equal(helper.cwd, folder(second))
    assert.equal(helper.noProject, true)

    const path = (id: string) => `smith:${id}`
    await call("/api/agent/delete", { path: path(forked) })
    assert.equal(await byId(forked), undefined)
    const archived = await call<{
      agents: Array<{ id: string; project: string }>
    }>("/api/agents/archived")
    assert.equal(archived.agents.find(({ id }) => id === forked)?.project, NONE)
    assert.ok((await stat(folder(forked))).isDirectory())
    const restored = await call<{ project: string }>("/api/agent/restore", {
      path: path(forked),
    })
    assert.equal(restored.project, NONE)
    assert.equal((await byId(forked))?.noProject, true)

    const movedState = smith.seen.length
    await call(`/api/agent/select?context=web&agent=${cloned}`, {})
    await call("/api/agent/move", { path: path(cloned), cwd: project })
    assert.equal(await byId(cloned), undefined)
    const inProject = await call<Index>(
      `/api/project-agents-index?project=${encodeURIComponent(project)}`
    )
    assert.deepEqual(
      inProject.agents.map(({ id, cwd, noProject }) => [id, cwd, noProject]),
      [[cloned, project, undefined]]
    )
    await smith.event(
      (event) =>
        event.type === "state_sync" &&
        event.agentKey === `session:${cloned}` &&
        event.project === project,
      movedState
    )
    await prompt("RUN: echo here > moved.txt", { agent: cloned })
    assert.equal(await readFile(join(project, "moved.txt"), "utf8"), "here\n")

    const orphan = join(data, NONE, "999999")
    const fresh = join(data, NONE, "999998")
    await mkdir(orphan)
    await mkdir(fresh)
    await writeFile(join(orphan, "old.txt"), "old")
    const hourAgo = new Date(Date.now() - 3_600_000)
    await utimes(orphan, hourAgo, hourAgo)
    await smith.stop()
    smith = await startSmith(data)
    const after = await smith.index()
    assert.deepEqual(
      after.agents.map(({ id, cwd, noProject }) => [id, cwd, noProject]).sort(),
      [
        [edited, folder(first), true],
        [second, folder(second), true],
        [helper.id, folder(second), true],
        [forked, folder(forked), true],
      ].sort()
    )
    await smith.prompt("RUN: echo again > again.txt", { agent: edited })
    assert.equal(
      await readFile(join(folder(first), "again.txt"), "utf8"),
      "again\n"
    )
    const left = await readdir(join(data, NONE))
    assert.ok(!left.includes("999999"))
    assert.ok(left.includes("999998"))
    assert.ok(left.includes(cloned.slice(1)))
  } finally {
    await smith.stop()
    model.close()
  }
})

void test("the sweep removes only old folders of deleted agents", async () => {
  const data = await realpath(await tempDir("smith-private-folders-"))
  const folders = new PrivateFolders(data)
  const kept = folders.create(1)
  const gone = folders.create(2)
  const draft = folders.folderOf(NONE)
  const old = Date.now() + 3_600_000
  assert.deepEqual(await folders.sweep(new Set(["1"])), [])
  assert.deepEqual(await folders.sweep(new Set(["1"]), old), [gone])
  assert.deepEqual((await readdir(join(data, NONE))).sort(), ["1", "draft"])
  assert.ok(folders.owns(kept) && folders.owns(draft))
  assert.ok(!folders.owns(data) && !folders.owns(`${data}/${NONE}-2/1`))
  assert.equal(folders.folderOf("/code/shop"), "/code/shop")
})

void test("the sidebar file never keeps a project for agents without one", async () => {
  const data = await tempDir("smith-no-project-sidebar-")
  const file = join(data, "sidebar.json")
  const sidebar = new SidebarState(file)
  assert.deepEqual(
    sidebar.update({ projects: [NONE, "/code/shop"] }).projects,
    ["/code/shop"]
  )
  sidebar.merge({ projects: [NONE] })
  assert.ok(!(await readFile(file, "utf8")).includes(NONE))
})
