/**
 * The sidebar operations (`services/sidebar.ts`): each change is one step
 * on the shared state, so the changes of other clients stay; the `ui_show`
 * event; remote machines; and the profiles that may only list.
 */
import assert from "node:assert/strict"
import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { test } from "node:test"

import { actionRemoved, findProfile } from "../src/core/profiles.ts"
import { DEFAULT_SETTINGS } from "../src/core/settings.ts"
import { SidebarState } from "../src/core/sidebar-state.ts"
import { DEFERRED_TOOLS, summaryOf } from "../src/extensions/deferred.ts"
import { HostBridge, type HostServices } from "../src/extensions/host.ts"
import {
  createSidebarExtension,
  SIDEBAR_TOOL_DESCRIPTION,
} from "../src/extensions/sidebar.ts"
import {
  formatSidebarList,
  parseSidebarRequest,
  SIDEBAR_CHANGE_ACTION,
  SidebarService,
  type SidebarAgentInfo,
  type SidebarMachines,
  type UiShowEvent,
} from "../src/services/sidebar.ts"
import { tempDir } from "./support.ts"

async function setup(agents: SidebarAgentInfo[] = []) {
  const root = await tempDir("smith-sidebar-tool-")
  const folders: Record<string, string> = {}
  for (const name of ["alpha", "beta", "gamma", "delta"]) {
    folders[name] = join(root, name)
    await mkdir(folders[name], { recursive: true })
  }
  await writeFile(join(root, "file.txt"), "x")
  const state = new SidebarState(join(root, "data", "sidebar.json"))
  const events: Array<{ type: string; [key: string]: unknown }> = []
  const service = new SidebarService({
    state,
    events: { push: (payload) => events.push(payload) },
    agents: {
      list: () => agents,
      find: (id) => agents.find((agent) => agent.id === id),
    },
  })
  return { root, folders, state, events, service }
}

void test("add checks the folder, keeps a listed project, and takes a place", async () => {
  const { root, folders, state, events, service } = await setup()
  const added = await service.add(folders.alpha!)
  assert.equal(added.changed, true)
  assert.deepEqual(added.projects, [folders.alpha])
  assert.match(added.message, /Added alpha/)
  assert.equal(events.length, 1)
  assert.equal(events[0]!.type, "sidebar_state")
  assert.equal(events[0]!.clientId, "")
  assert.deepEqual(events[0]!.projects, [folders.alpha])

  // A trailing slash and `..` are the same folder; listed is not an error.
  const again = await service.add(`${folders.beta}/../alpha/`)
  assert.equal(again.changed, false)
  assert.match(again.message, /in the sidebar already/)
  assert.equal(events.length, 1)

  await service.add(folders.beta!, { top: true })
  await service.add(folders.gamma!, { to: 2 })
  // A relative path is from cwd.
  await service.add("delta", { before: "alpha" }, root)
  assert.deepEqual(state.snapshot().projects, [
    folders.beta,
    folders.gamma,
    folders.delta,
    folders.alpha,
  ])

  // A listed project with a place moves.
  const moved = await service.add(folders.alpha!, { top: true })
  assert.equal(moved.changed, true)
  assert.equal(state.snapshot().projects[0], folders.alpha)

  await assert.rejects(service.add(join(root, "missing")), /No folder at/)
  await assert.rejects(service.add(join(root, "file.txt")), /is not a folder/)
  await assert.rejects(service.add("relative"), /Give an absolute path/)
  await assert.rejects(
    service.add(folders.beta!, { top: true, to: 2 }),
    /Give only one place/
  )
})

void test("move takes a place from 1, top, bottom, before, or after", async () => {
  const { folders, state, service } = await setup()
  for (const name of ["alpha", "beta", "gamma", "delta"])
    await service.add(folders[name]!)
  const order = () =>
    state.snapshot().projects.map((path) => path.split("/").at(-1))

  service.move("delta", { top: true })
  assert.deepEqual(order(), ["delta", "alpha", "beta", "gamma"])
  service.move("delta", { bottom: true })
  assert.deepEqual(order(), ["alpha", "beta", "gamma", "delta"])
  service.move(folders.alpha!, { to: 3 })
  assert.deepEqual(order(), ["beta", "gamma", "alpha", "delta"])
  // A place after the end is the end.
  service.move("beta", { to: 99 })
  assert.deepEqual(order(), ["gamma", "alpha", "delta", "beta"])
  service.move("beta", { before: "alpha" })
  assert.deepEqual(order(), ["gamma", "beta", "alpha", "delta"])
  service.move("gamma", { after: folders.delta! })
  assert.deepEqual(order(), ["beta", "alpha", "delta", "gamma"])
  const same = service.move("gamma", { bottom: true })
  assert.equal(same.changed, false)
  assert.match(same.message, /place 4 of 4/)

  assert.throws(() => service.move("alpha", {}), /move needs a place/)
  assert.throws(
    () => service.move("alpha", { before: "alpha" }),
    /is not in the sidebar \(or it is the project that moves\)/
  )
  assert.throws(
    () => service.move("/nowhere", { top: true }),
    /\/nowhere is not in the sidebar/
  )
})

void test("remove hides a project; collapse, expand, pin, and unpin change one entry", async () => {
  const agents: SidebarAgentInfo[] = [
    { id: "s2", title: "Newer", project: "", busy: true, needsInput: false },
    { id: "s1", title: "Older", project: "", busy: false, needsInput: true },
  ]
  const { folders, state, service } = await setup(agents)
  for (const agent of agents) agent.project = folders.alpha!
  await service.add(folders.alpha!)
  await service.add(folders.beta!)

  assert.equal(service.setCollapsed("beta", true).changed, true)
  assert.equal(service.setCollapsed("beta", true).changed, false)
  assert.deepEqual(state.snapshot().collapsedProjects, {
    [folders.beta!]: true,
  })
  service.setCollapsed("beta", false)
  assert.deepEqual(state.snapshot().collapsedProjects, {})
  service.setCollapsed("alpha", true)

  service.setPinned("s1", true)
  service.setPinned("smith:s2", true)
  assert.deepEqual(state.snapshot().pinnedAgentKeys, [
    "path:smith:s2",
    "path:smith:s1",
  ])
  assert.throws(() => service.setPinned("s9", true), /Unknown agent: s9/)

  const list = service.list()
  assert.deepEqual(list.projects[0], {
    position: 1,
    path: folders.alpha,
    label: "alpha",
    collapsed: true,
    agents: 2,
    running: 1,
    waiting: 1,
  })
  assert.deepEqual(list.pinned[1], {
    key: "path:smith:s1",
    agentId: "s1",
    title: "Older",
    project: folders.alpha,
  })
  assert.match(
    formatSidebarList(list),
    /1\. alpha .*\(collapsed\) {2}2 agents, 1 running, 1 waiting for the user/
  )

  // Other forms of a pin key unpin too.
  state.update({ pinnedAgentKeys: ["id:s1", "path:smith:s2"] })
  service.setPinned("s1", false)
  assert.deepEqual(state.snapshot().pinnedAgentKeys, ["path:smith:s2"])

  const removed = service.remove("alpha")
  assert.equal(removed.changed, true)
  assert.match(removed.message, /Its folder and agents stay/)
  assert.deepEqual(state.snapshot().projects, [folders.beta])
  assert.deepEqual(state.snapshot().collapsedProjects, {})
  // Pins of its agents stay, as with Remove from List.
  assert.deepEqual(state.snapshot().pinnedAgentKeys, ["path:smith:s2"])
  assert.equal(service.remove(folders.alpha!).changed, false)
})

void test("each change keeps the changes that other clients made", async () => {
  const { folders, state, service } = await setup()
  await service.add(folders.alpha!)
  // Another device adds a project, collapses one, and pins an agent.
  state.merge({
    projects: [folders.beta],
    collapsedProjects: { [folders.beta!]: true },
    pinnedAgentKeys: ["path:smith:s7"],
  })
  await service.add(folders.gamma!, { top: true })
  assert.deepEqual(state.snapshot().projects, [
    folders.gamma,
    folders.alpha,
    folders.beta,
  ])
  // A page replaces its list in the meantime.
  state.update({ projects: [folders.beta, folders.alpha, folders.gamma] })
  service.remove("alpha")
  service.move("gamma", { top: true })
  assert.deepEqual(state.snapshot().projects, [folders.gamma, folders.beta])
  assert.deepEqual(state.snapshot().collapsedProjects, {
    [folders.beta!]: true,
  })
  assert.deepEqual(state.snapshot().pinnedAgentKeys, ["path:smith:s7"])
})

void test("show sends ui_show to the open pages and says how many got it", async () => {
  const agents: SidebarAgentInfo[] = [
    { id: "s5", title: "Recent", project: "", busy: false, needsInput: false },
    { id: "s3", title: "Old", project: "", busy: false, needsInput: false },
  ]
  const { folders, service } = await setup(agents)
  for (const agent of agents) agent.project = folders.alpha!
  await service.add(folders.alpha!)
  await service.add(folders.beta!)

  const none = service.show({ action: "show", path: "alpha" })
  assert.equal(none.clients, 0)
  assert.match(none.message, /No Smith page is open/)

  const pages: UiShowEvent[][] = [[], []]
  const stops = pages.map((page) => service.onShow((event) => page.push(event)))
  const project = service.show({ action: "show", path: "beta" })
  assert.equal(project.clients, 2)
  assert.match(project.message, /in 2 open Smith pages/)
  assert.deepEqual(
    { ...pages[0]![0]!, id: "" },
    { type: "ui_show", id: "", machineId: "local", project: folders.beta }
  )
  assert.equal(pages[0]![0]!.id, pages[1]![0]!.id)

  // open: the project's most recent agent opens too.
  service.show({ action: "show", path: "alpha", open: true })
  assert.equal(pages[0]![1]!.agentId, "s5")
  assert.equal(pages[0]![1]!.project, folders.alpha)

  const agent = service.show({ action: "show", agent: "s3" })
  assert.equal(agent.agentId, "s3")
  assert.equal(pages[1]![2]!.agentId, "s3")
  assert.equal(pages[1]![2]!.project, folders.alpha)
  assert.notEqual(pages[1]![1]!.id, pages[1]![2]!.id)

  assert.throws(
    () => service.show({ action: "show", agent: "s99" }),
    /Unknown agent/
  )
  assert.throws(
    () => service.show({ action: "show", path: "/not/listed" }),
    /is not in the sidebar/
  )
  stops[0]!()
  assert.equal(service.show({ action: "show", path: "beta" }).clients, 1)
})

void test("a hub sends operations to a remote machine and shows it in its pages", async () => {
  const remote = await setup([
    { id: "s4", title: "Remote", project: "", busy: false, needsInput: false },
  ])
  const hub = await setup()
  const calls: Array<{ path: string; body: unknown }> = []
  const connection = {
    profile: { id: "m-work", label: "workbox" },
    online: true,
    state: "online",
    async request(_method: string, path: string, options?: { body?: unknown }) {
      calls.push({ path, body: options?.body })
      return {
        ok: true,
        ...(await remote.service.run(
          parseSidebarRequest(options?.body as Record<string, unknown>)
        )),
      }
    },
  }
  const machines: SidebarMachines = {
    find: (name) =>
      name === "workbox" || name === "m-work" ? connection : undefined,
    list: () => [{ label: "workbox" }],
  }
  const service = new SidebarService({
    state: hub.state,
    events: { push: () => undefined },
    agents: { list: () => [], find: () => undefined },
    machines: () => machines,
  })
  const shown: UiShowEvent[] = []
  service.onShow((event) => shown.push(event))

  await service.run(
    { action: "add", path: remote.folders.alpha!, cwd: "/hub/cwd" },
    "workbox"
  )
  assert.deepEqual(remote.state.snapshot().projects, [remote.folders.alpha])
  assert.deepEqual(hub.state.snapshot().projects, [])
  // The hub's folder means nothing on the machine.
  assert.equal((calls[0]!.body as { cwd?: string }).cwd, undefined)

  remote.service.onShow(() => undefined)
  const result = await service.run({ action: "show", agent: "workbox:s4" })
  assert.equal(result.action, "show")
  assert.equal((calls[1]!.body as { agent?: string }).agent, "s4")
  assert.equal(shown.length, 1)
  assert.equal(shown[0]!.machineId, "m-work")
  assert.equal(shown[0]!.agentId, "s4")
  // One page on the machine and one on the hub.
  assert.equal(result.action === "show" ? result.clients : 0, 2)
  assert.match(
    result.action === "show" ? result.message : "",
    /agent workbox:s4 in 2 open Smith pages/
  )

  await assert.rejects(
    service.run({ action: "list" }, "nowhere"),
    /Unknown machine: nowhere\. Machines: workbox\./
  )
  connection.online = false
  connection.state = "offline"
  await assert.rejects(
    service.run({ action: "list" }, "workbox"),
    /workbox is offline\. Try again/
  )
})

void test("requests check their action and place", () => {
  assert.throws(
    () => parseSidebarRequest({ action: "delete" }),
    /action must be one of/
  )
  assert.throws(
    () => parseSidebarRequest({ action: "move", to: 0 }),
    /to must be a whole number from 1/
  )
  assert.deepEqual(
    parseSidebarRequest({
      action: "move",
      path: " /a ",
      to: "2",
      top: false,
      extra: 1,
    }),
    { action: "move", path: "/a", to: 2 }
  )
})

void test("the sidebar tool is deferred, and reviewer and read-only may only list", async () => {
  assert.ok(DEFERRED_TOOLS.includes("sidebar"))
  const line = summaryOf({ name: "sidebar", description: "" })
  assert.ok(line.split(/\s+/).length <= 15, line)
  assert.match(SIDEBAR_TOOL_DESCRIPTION, /only when the user asks/)
  assert.match(SIDEBAR_TOOL_DESCRIPTION, /deletes no files and no agents/)

  for (const name of ["reviewer", "read-only"])
    assert.ok(actionRemoved(SIDEBAR_CHANGE_ACTION, findProfile(name)), name)
  for (const name of ["full", "builder"])
    assert.ok(!actionRemoved(SIDEBAR_CHANGE_ACTION, findProfile(name)), name)
  // The researcher profile does not have the extension at all.
  assert.ok(!findProfile("researcher")?.extensions?.includes("sidebar"))

  const { folders, state, service } = await setup()
  await service.add(folders.alpha!)
  let profile = "reviewer"
  const host = new HostBridge()
  host.bind({
    agents: {
      has: (id: string | undefined): id is string => id === "s1",
      meta: () => ({
        cwd: folders.beta!,
        profile,
        firstMessage: "",
        messageCount: 0,
      }),
    },
    settings: () => DEFAULT_SETTINGS,
    sidebar: service,
  } as unknown as HostServices)
  const tool = createSidebarExtension(host).tools![0]!
  const call = (args: Record<string, unknown>) =>
    tool.execute(
      args as never,
      {
        conversationId: 1,
        agent: async () => ({ cwd: folders.beta }),
      } as never,
      { abortSignal: new AbortController().signal } as never
    ) as Promise<{ isError?: boolean; output: Array<{ text: string }> }>

  const listed = await call({ action: "list" })
  assert.ok(!listed.isError)
  assert.match(listed.output[0]!.text, /1\. alpha/)
  const denied = await call({ action: "remove", path: "alpha" })
  assert.ok(denied.isError)
  assert.match(denied.output[0]!.text, /may not use sidebar\.change/)
  assert.deepEqual(state.snapshot().projects, [folders.alpha])

  profile = "full"
  // A relative path is from the agent's folder.
  const added = await call({ action: "add", path: "../gamma", top: true })
  assert.ok(!added.isError, added.output[0]!.text)
  assert.deepEqual(state.snapshot().projects, [folders.gamma, folders.alpha])
  const failed = await call({ action: "add", path: "../missing" })
  assert.ok(failed.isError)
  assert.match(failed.output[0]!.text, /No folder at/)
})
