import assert from "node:assert/strict"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"

import { SidebarState, rebaseList } from "../src/core/sidebar-state.ts"
import { tempDir } from "./support.ts"

void test("sidebar state saves changes and reloads them", async () => {
  const file = join(await tempDir("smith-sidebar-"), "sidebar.json")
  const state = new SidebarState(file)
  assert.deepEqual(state.snapshot(), {
    projects: [],
    pinnedAgentKeys: [],
    collapsedProjects: {},
    pinOrder: [],
    revision: 0,
    initialized: false,
  })

  const saved = state.update({
    projects: [" /a ", "/b", "/a", "", 3],
    collapsedProjects: { "/a": true, "/b": false },
  })
  assert.deepEqual(saved.projects, ["/a", "/b"])
  assert.deepEqual(saved.collapsedProjects, { "/a": true })
  assert.deepEqual(saved.pinnedAgentKeys, [])
  assert.equal(saved.revision, 1)
  assert.equal(saved.initialized, true)

  // A partial change keeps the other fields.
  state.update({ pinnedAgentKeys: ["s1"] })
  const reloaded = new SidebarState(file).snapshot()
  assert.deepEqual(reloaded, {
    projects: ["/a", "/b"],
    pinnedAgentKeys: ["s1"],
    collapsedProjects: { "/a": true },
    pinOrder: [],
    revision: 2,
    initialized: true,
  })
})

void test("sidebar merge keeps the shared order first", async () => {
  const file = join(await tempDir("smith-sidebar-"), "sidebar.json")
  const state = new SidebarState(file)
  state.update({
    projects: ["/b", "/a"],
    pinnedAgentKeys: ["s1"],
    collapsedProjects: { "/a": true },
  })
  const merged = state.merge({
    projects: ["/c", "/a", "/d"],
    pinnedAgentKeys: ["s2", "s1"],
    collapsedProjects: { "/c": true },
  })
  assert.deepEqual(merged.projects, ["/b", "/a", "/c", "/d"])
  assert.deepEqual(merged.pinnedAgentKeys, ["s1", "s2"])
  assert.deepEqual(merged.collapsedProjects, { "/a": true, "/c": true })
  assert.equal(merged.revision, 2)
})

void test("sidebar state keeps the stored field names in its file", async () => {
  const file = join(await tempDir("smith-sidebar-"), "sidebar.json")
  writeFileSync(
    file,
    JSON.stringify({
      directories: ["/a"],
      pinnedSessionKeys: ["session:s1"],
      collapsedDirectories: { "/a": true },
      revision: 4,
    })
  )
  const state = new SidebarState(file)
  assert.deepEqual(state.snapshot().projects, ["/a"])
  assert.deepEqual(state.snapshot().pinnedAgentKeys, ["session:s1"])
  state.update({ projects: ["/a", "/b"] })
  const stored = JSON.parse(readFileSync(file, "utf8")) as Record<
    string,
    unknown
  >
  assert.deepEqual(stored.directories, ["/a", "/b"])
  assert.deepEqual(stored.pinnedSessionKeys, ["session:s1"])
  assert.deepEqual(stored.collapsedDirectories, { "/a": true })
  assert.equal(stored.projects, undefined)
})

void test("an update with base applies only the device's own operations", async () => {
  const file = join(await tempDir("smith-sidebar-"), "sidebar.json")
  const state = new SidebarState(file)
  state.update({
    projects: ["/one", "/two", "/three"],
    pinnedAgentKeys: ["s1", "s2"],
    collapsedProjects: { "/one": true },
  })
  // A fresh browser added the project of its agent to an empty list before
  // it read the server's list.
  const added = state.update(
    {
      projects: ["/three"],
      pinnedAgentKeys: ["s3"],
      collapsedProjects: { "/three": true },
    },
    { projects: [], pinnedAgentKeys: [], collapsedProjects: {} }
  )
  assert.deepEqual(added.projects, ["/one", "/two", "/three"])
  assert.deepEqual(added.pinnedAgentKeys, ["s3", "s1", "s2"])
  assert.deepEqual(added.collapsedProjects, { "/one": true, "/three": true })

  // Without base, the list is replaced (pages from before this change).
  assert.deepEqual(state.update({ projects: ["/three"] }).projects, ["/three"])
})

void test("rebaseList keeps entries that the device did not see", () => {
  const current = ["/a", "/b", "/x", "/c"]
  // Remove.
  assert.deepEqual(rebaseList(["/a", "/b", "/c"], ["/a", "/c"], current), [
    "/a",
    "/x",
    "/c",
  ])
  // Add after its neighbor, or at the top.
  assert.deepEqual(
    rebaseList(["/a", "/b"], ["/n", "/a", "/m", "/b"], current),
    ["/n", "/a", "/m", "/b", "/x", "/c"]
  )
  // An entry that the server has already stays in its place.
  assert.deepEqual(rebaseList(["/a"], ["/c", "/a"], current), current)
  // Move: the device's order, and /x after its predecessor.
  assert.deepEqual(
    rebaseList(["/a", "/b", "/c"], ["/c", "/a", "/b"], current),
    ["/c", "/a", "/b", "/x"]
  )
  // A move of an entry that another device removed does not bring it back.
  assert.deepEqual(
    rebaseList(["/a", "/b", "/z"], ["/z", "/b", "/a"], current),
    ["/b", "/x", "/c", "/a"]
  )
})

void test("the order of the pins is saved, and two devices keep their moves", async () => {
  const file = join(await tempDir("smith-pin-order-"), "sidebar.json")
  const state = new SidebarState(file)
  state.update({ pinOrder: ["local\na", "m1\nb", "local\nc"] })
  const base = state.snapshot().pinOrder
  // One device adds a pin, and another one moves one from the same start.
  state.update({ pinOrder: ["m2\nd", ...base] }, { pinOrder: base })
  state.update(
    { pinOrder: ["local\nc", "local\na", "m1\nb"] },
    { pinOrder: base }
  )
  assert.deepEqual(new SidebarState(file).snapshot().pinOrder, [
    "m2\nd",
    "local\nc",
    "local\na",
    "m1\nb",
  ])
  // A change of something else keeps it.
  state.apply((current) => ({ ...current, projects: ["/x"] }))
  assert.equal(state.snapshot().pinOrder.length, 4)
})
