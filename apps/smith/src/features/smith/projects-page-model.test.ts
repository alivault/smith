import { describe, expect, test } from "vite-plus/test"

import type { AgentListEntry } from "@/lib/smith/api"
import {
  gitAnswer,
  gitDetails,
} from "@/features/smith/plugins/git-projects-model"
import {
  liveProject,
  projectMatches,
  sameLiveProject,
  sameRepository,
  sortByActivity,
} from "@/features/smith/projects-page-model"

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute))

function agent(
  id: string,
  minute: number,
  more: Partial<AgentListEntry> = {}
): AgentListEntry {
  return {
    id,
    path: `smith:${id}`,
    cwd: "/p",
    title: `Agent ${id}`,
    lastMessageAt: at(minute).toISOString(),
    ...more,
  } as AgentListEntry
}

describe("liveProject", () => {
  test("counts states as the sidebar does; the latest is no subagent", () => {
    expect(
      liveProject([
        agent("a", 1, { needsInput: true }),
        agent("b", 5, { streaming: true, unread: true }),
        agent("c", 3, { unread: true }),
        agent("d", 9, { parent: "b", needsInput: true }),
        agent("e", 2, { waiting: "jobs" }),
        agent("f", 20, { optimistic: true }),
        undefined,
      ])
    ).toEqual({
      statuses: { waiting: 2, working: 1, done: 1 },
      latest: { id: "b", time: at(5).getTime() },
    })
  })

  test("is the same when nothing that a row shows changes", () => {
    const before = liveProject([agent("a", 1)])
    expect(
      sameLiveProject(
        before,
        liveProject([agent("a", 1, { lastMessagePreview: "New text" })])
      )
    ).toBe(true)
    expect(
      sameLiveProject(before, liveProject([agent("a", 1, { unread: true })]))
    ).toBe(false)
    expect(sameLiveProject(before, liveProject([agent("a", 2)]))).toBe(false)
  })
})

test("sortByActivity keeps the order of rows with the same time", () => {
  const times: Record<string, number> = { "/a": 1, "/b": 5 }
  expect(
    sortByActivity(["/x", "/a", "/y", "/b"], (path) => times[path] ?? 0)
  ).toEqual(["/b", "/a", "/x", "/y"])
})

test("the search finds words in the path, the machine and the branch", () => {
  const path = "/Users/me/code/shop-web"
  const more = ["studio", "feature/cart"]
  expect(projectMatches("SHOP", path, [])).toBe(true)
  expect(projectMatches("~/code/shop", path, [])).toBe(true)
  expect(projectMatches("shop feature", path, more)).toBe(true)
  expect(projectMatches("studio shop", path, more)).toBe(true)
  expect(projectMatches("shop other", path, more)).toBe(false)
})

test("a git event is for the projects in the repository and around it", () => {
  expect(sameRepository("/code/app", "/code/app")).toBe(true)
  expect(sameRepository("/code/app/packages/web", "/code/app")).toBe(true)
  expect(sameRepository("/code", "/code/app")).toBe(true)
  expect(sameRepository("/code/app-two", "/code/app")).toBe(false)
})

describe("the Git facts", () => {
  test("tells the pending folders from the others", () => {
    expect(
      gitAnswer({
        folders: { "/a": { state: "pending" }, "/b": { state: "none" } },
      })
    ).toEqual({ facts: { "/b": { state: "none" } }, pending: ["/a"] })
  })
  test("names the head", () => {
    const head = (repository: { branch?: string; revision?: string }) =>
      gitDetails({
        state: "repository",
        repository: { ...repository, changedFiles: 0 },
      })
    expect(head({ branch: "main", revision: "1234567" })).toEqual(["main"])
    expect(head({ revision: "1234567" })).toEqual(["1234567 (detached)"])
    expect(head({})).toEqual(["No commits"])
    expect(gitDetails({ state: "none" })).toEqual([])
  })
})
