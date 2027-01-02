import assert from "node:assert/strict"
import { mkdir, readdir, readFile, realpath, stat } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"

import { SidebarState } from "../src/core/sidebar-state.ts"
import {
  startModel,
  startSmith,
  type Index,
  type State,
  type Summary,
} from "./smith-process.ts"
import { tempDir } from "./support.ts"

const NONE = "no-project"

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
    assert.ok(left.includes(cloned.slice(1)))
  } finally {
    await smith.stop()
    model.close()
  }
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
