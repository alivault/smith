import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdir, realpath } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"

import { startModel, startSmith } from "./smith-process.ts"
import { tempDir } from "./support.ts"

const INSTRUCTION = /You are the main agent of this project/

type Tree = {
  nodes: Array<{ entry: { id: string; message?: { role: string } } }>
}

type Sections = {
  sections: Array<{ id: string; title: string; text: string }>
}

void test("a project has at most one main agent", async () => {
  const data = await realpath(await tempDir("smith-main-agent-"))
  const shop = join(data, "code", "shop")
  const blog = join(data, "code", "blog")
  for (const project of [shop, blog]) await mkdir(project, { recursive: true })
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=T", "-c", "user.email=t@t", ...args],
      {
        cwd: blog,
      }
    )
  git("init", "-q")
  git("commit", "-q", "--allow-empty", "-m", "start")
  const model = await startModel(join(data, "agent"))
  let server = await startSmith(data)
  const pathOf = (id: string) => `smith:${id}`
  const mains = async (project = shop) =>
    (await server.index(project)).agents
      .filter(({ main }) => main)
      .map(({ id }) => id)
  const makeMain = (id: string) =>
    server.call("/api/agent/main", { path: pathOf(id) })
  const start = async (
    message: string,
    options: { mainAgent?: boolean } = {}
  ) => {
    await server.call("/api/agent/new?context=web", { cwd: shop })
    return server.prompt(message, { draftCwd: shop, ...options })
  }
  const instructions = async (agent: string) =>
    (
      await server.call<Sections>(
        `/api/agent/system-prompt?context=web&agent=${agent}`
      )
    ).sections.find(({ id }) => id === "main_agent")
  const lastQuestion = async (agent: string) =>
    (await server.call<Tree>(`/api/agent/tree?agent=${agent}`)).nodes.findLast(
      ({ entry }) => entry.message?.role === "user"
    )!.entry.id
  try {
    const first = await start("Hello there", { mainAgent: true })
    assert.deepEqual(await mains(), [first])
    assert.equal((await server.index(shop)).agents[0]?.title, "shop")
    assert.match(model.prompts.at(-1)!, INSTRUCTION)

    const second = await start("Hello again")
    assert.deepEqual(await mains(), [first])
    assert.doesNotMatch(model.prompts.at(-1)!, INSTRUCTION)

    const before = await server.index(shop)
    await makeMain(second)
    assert.deepEqual(await mains(), [second])
    const changes = await server.call<{
      lists: Record<string, { changed?: Array<{ id: string }> }>
    }>(
      `/api/project-agents-indexes?project=${encodeURIComponent(shop)}&since=${encodeURIComponent(before.cursor)}`
    )
    assert.deepEqual(
      changes.lists[shop]!.changed?.map(({ id }) => id).sort(),
      [first, second].sort()
    )
    const summary = await server.call<{
      agents: Array<{ id: string; main?: boolean }>
    }>("/api/machine/summary")
    assert.deepEqual(
      summary.agents.filter(({ main }) => main).map(({ id }) => id),
      [second]
    )

    assert.ok(await instructions(first))
    await server.prompt("And you?", { agent: first })
    assert.equal(await instructions(first), undefined)
    await server.prompt("Once more", { agent: second })
    assert.equal((await instructions(second))?.title, "Main agent")

    const { agentId: edited } = await server.call<{ agentId: string }>(
      `/api/agent/tree?context=web&agent=${second}`,
      { targetId: await lastQuestion(second), clientEditor: true }
    )
    assert.notEqual(edited, second)
    assert.deepEqual(await mains(), [edited])
    await server.prompt("Another way", { agent: edited })
    assert.match((await instructions(edited))!.text, INSTRUCTION)

    await server.call(`/api/agent/clone?context=web&agent=${edited}`, {})
    await server.call(`/api/agent/fork?context=web&agent=${edited}`, {
      entryId: await lastQuestion(edited),
    })
    assert.deepEqual(await mains(), [edited])

    await server.call("/api/agent/delete", { path: pathOf(edited) })
    assert.deepEqual(await mains(), [])
    await server.call("/api/agent/restore", { path: pathOf(edited) })
    assert.deepEqual(await mains(), [edited])

    await server.call("/api/agent/delete", { path: pathOf(edited) })
    await makeMain(first)
    await server.call("/api/agent/restore", { path: pathOf(edited) })
    assert.deepEqual(await mains(), [first])

    await server.stop()
    server = await startSmith(data)
    assert.deepEqual(await mains(), [first])

    await server.call("/api/agent/move", { path: pathOf(first), cwd: blog })
    assert.deepEqual(await mains(), [])
    assert.deepEqual(await mains(blog), [])
    assert.equal((await server.index(blog)).agents[0]?.id, first)

    await server.prompt("SPAWN: Say hello", { agent: first })
    const helper = (await server.index(blog)).agents.find(
      ({ title }) => title === "Helper"
    )
    assert.ok(helper)
    await assert.rejects(makeMain(helper.id), /Only an agent of a project/)

    await server.call("/api/agent/new?context=web", { cwd: "no-project" })
    const free = await server.prompt("Hello", {
      draftCwd: "no-project",
      mainAgent: true,
    })
    assert.equal((await server.index()).agents[0]?.main, undefined)
    await assert.rejects(makeMain(free), /Only an agent of a project/)
  } finally {
    await server.stop()
    model.close()
  }
})
