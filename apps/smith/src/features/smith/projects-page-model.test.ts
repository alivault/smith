import { describe, expect, test } from "vite-plus/test"

import type { AgentListEntry } from "@/lib/smith/api"
import {
  gitAnswer,
  gitSummary,
  headLabel,
  upstreamText,
} from "@/features/smith/plugins/git-projects-model"
import {
  agentCountText,
  liveProject,
  mergeProject,
  projectMatches,
  projectsSummary,
  sameLiveProject,
  sameRepository,
  sortByActivity,
  splitPath,
  type ProjectOverview,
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

const overview = (more: Partial<ProjectOverview> = {}): ProjectOverview => ({
  folder: "ok",
  agentCount: 0,
  jobs: [],
  worktrees: 0,
  servers: [],
  ...more,
})

describe("liveProject", () => {
  test("counts states as the sidebar does, and agents without subagents", () => {
    const live = liveProject([
      agent("a", 1, { needsInput: true }),
      agent("b", 5, { streaming: true, unread: true }),
      agent("c", 3, { unread: true }),
      agent("d", 9, { parent: "b", needsInput: true }),
      agent("e", 2, { waiting: "jobs" }),
      agent("f", 20, { optimistic: true }),
      undefined,
    ])
    expect(live.statuses).toEqual({
      waiting: 2,
      working: 1,
      pending: 1,
      done: 1,
    })
    expect(live.agentCount).toBe(4)
    expect(live.latest).toEqual({
      id: "b",
      title: "Agent b",
      time: at(5).getTime(),
    })
  })

  test("lists the jobs that run, not the failed ones", () => {
    const live = liveProject([
      agent("a", 1, {
        jobs: [
          { id: "1", name: "dev", state: "running" },
          { id: "2", name: "test", state: "failed" },
        ],
      }),
    ])
    expect(live.jobs.map((job) => job.name)).toEqual(["dev"])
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
  })
})

describe("mergeProject", () => {
  test("an older server: only what the agents say", () => {
    const live = liveProject([agent("a", 1)])
    expect(mergeProject(live, undefined)).toEqual({
      agentCount: 1,
      latest: live.latest,
      jobs: [],
    })
  })

  test("adds what the page does not know, and live agents win", () => {
    const job = (agentId: string) => ({
      id: `job-${agentId}`,
      name: "dev",
      state: "running" as const,
      agentId,
      agentTitle: agentId,
    })
    const live = liveProject([agent("a", 1)])
    const merged = mergeProject(
      live,
      overview({
        agentCount: 40,
        latest: { id: "old", title: "Old", time: at(9).getTime() },
        // The job of "a" ended after the overview.
        jobs: [job("a"), job("archived")],
      })
    )
    expect(merged.agentCount).toBe(40)
    expect(merged.latest?.id).toBe("old")
    expect(merged.jobs.map((entry) => entry.agentId)).toEqual(["archived"])
    expect(
      mergeProject(
        live,
        overview({ latest: { id: "a", title: "Before", time: 9e15 } })
      ).latest?.title
    ).toBe("Agent a")
  })
})

test("sortByActivity keeps the sidebar order for the same time", () => {
  const times: Record<string, number> = { "/a": 1, "/b": 5 }
  expect(
    sortByActivity(["/x", "/a", "/y", "/b"], (path) => times[path] ?? 0)
  ).toEqual(["/b", "/a", "/x", "/y"])
})

test("the search finds words in the path and the branch", () => {
  const path = "/Users/me/code/shop-web"
  expect(projectMatches("SHOP", path, [])).toBe(true)
  expect(projectMatches("~/code/shop", path, [])).toBe(true)
  expect(projectMatches("shop feature", path, ["feature/cart"])).toBe(true)
  expect(projectMatches("shop other", path, ["feature/cart"])).toBe(false)
})

test("a git event is for the projects in the repository and around it", () => {
  expect(sameRepository("/code/app", "/code/app")).toBe(true)
  expect(sameRepository("/code/app/packages/web", "/code/app")).toBe(true)
  expect(sameRepository("/code", "/code/app")).toBe(true)
  expect(sameRepository("/code/app-two", "/code/app")).toBe(false)
})

test("the summary has only what is worth a look", () => {
  expect(projectsSummary(7, { waiting: 0, working: 0 }, [])).toBe("7 projects")
  expect(
    projectsSummary(1, { waiting: 1, working: 3 }, [
      "4 projects have uncommitted changes",
    ])
  ).toBe(
    "1 project · 1 agent waits for you · 3 agents work · 4 projects have uncommitted changes"
  )
  expect(agentCountText(0)).toBe("No agents")
})

describe("the Git column", () => {
  const repository = { branch: "main", changedFiles: 0 }
  test("tells the pending folders from the others", () => {
    expect(
      gitAnswer({
        folders: { "/a": { state: "pending" }, "/b": { state: "none" } },
      })
    ).toEqual({ facts: { "/b": { state: "none" } }, pending: ["/a"] })
  })
  test("names the head", () => {
    expect(headLabel(repository)).toBe("main")
    expect(headLabel({ revision: "1234567", changedFiles: 0 })).toBe(
      "1234567 (detached)"
    )
  })
  test("says ahead and behind only when there is something", () => {
    const name = "origin/main"
    expect(upstreamText(undefined)).toBe("")
    expect(upstreamText({ name, ahead: 0, behind: 0 })).toBe("")
    expect(upstreamText({ name, ahead: 2, behind: 1 })).toBe(
      "2 ahead, 1 behind of origin/main"
    )
  })
  test("counts the projects with changes", () => {
    expect(gitSummary([{ state: "none" }])).toEqual([])
    expect(
      gitSummary([
        { state: "repository", repository: { ...repository, changedFiles: 3 } },
        { state: "repository", repository },
      ])
    ).toEqual(["1 project has uncommitted changes"])
  })
})

test("a path keeps its last two folders", () => {
  expect(splitPath("~/code/work/app")).toEqual(["~/code", "/work/app"])
  expect(splitPath("/srv/www/app")).toEqual(["/srv", "/www/app"])
  expect(splitPath("~/app")).toEqual(["", "~/app"])
  expect(splitPath("/srv/app")).toEqual(["", "/srv/app"])
  expect(splitPath("/")).toEqual(["", "/"])
})
