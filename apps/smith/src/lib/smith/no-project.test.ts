import { describe, expect, test } from "vite-plus/test"

import {
  formatDisplayPath,
  formatFolderName,
  startProject,
} from "@/features/smith/app-shell-common"
import { offersNoProject } from "@/features/smith/machine-store"
import { greetingOf } from "@/features/smith/new-agent-greeting"
import { normalizeStoredProjectList } from "@/lib/smith"
import { LOCAL_MACHINE_ID } from "@/lib/smith/machine"
import {
  NO_PROJECT,
  NO_PROJECT_FEATURE,
  shownFolder,
  withShownFolder,
  withShownFolders,
} from "@/lib/smith/no-project"

const FOLDER = "/Users/ali/.smith/no-project/12"

describe("the start choice of the New agent page", () => {
  const start = (options: Partial<Parameters<typeof startProject>[0]>) =>
    startProject({
      agentProject: undefined,
      sidebarProjects: [],
      storedProject: "",
      canHaveNoProject: true,
      ...options,
    })

  test("is No project, also when an agent of a project is shown", () => {
    expect(start({})).toBe(NO_PROJECT)
    expect(
      start({ agentProject: "/code/a", sidebarProjects: ["/code/shop"] })
    ).toBe(NO_PROJECT)
  })

  test("on an older machine follows the agent, the sidebar, the last choice", () => {
    const old = { canHaveNoProject: false }
    const sidebarProjects = ["/code/shop"]
    expect(start(old)).toBe("")
    expect(start({ ...old, sidebarProjects })).toBe("/code/shop")
    expect(start({ ...old, sidebarProjects, agentProject: "/code/a" })).toBe(
      "/code/a"
    )
    expect(start({ ...old, storedProject: "/code/b" })).toBe("/code/b")
  })

  test("needs a machine that knows it", () => {
    expect(offersNoProject(["git"], "m_box")).toBe(false)
    expect(offersNoProject(["git", NO_PROJECT_FEATURE], "m_box")).toBe(true)
    expect(offersNoProject(undefined, "m_box")).toBe(false)
    expect(offersNoProject(undefined, LOCAL_MACHINE_ID)).toBe(true)
  })
})

describe("the place of an agent without a project", () => {
  test("is No project, never its private folder", () => {
    for (const agent of [
      { cwd: FOLDER, noProject: true },
      { cwd: FOLDER, project: NO_PROJECT },
      { cwd: NO_PROJECT },
    ]) {
      const folder = shownFolder(agent)
      expect(formatFolderName(folder)).toBe("No project")
      expect(formatDisplayPath(folder)).toBe("No project")
      expect(withShownFolder(agent).cwd).toBe(NO_PROJECT)
    }
  })

  test("stays as it is for other agents", () => {
    const agent = { cwd: "/work/tree", project: "/code/shop" }
    expect(withShownFolder(agent)).toBe(agent)
    const indexes = { "/code/shop": { agents: [agent] } }
    expect(withShownFolders(indexes)).toBe(indexes)
  })

  test("is known in the lists of the server", () => {
    const indexes = {
      "/code/shop": { agents: [{ cwd: "/code/shop" }] },
      [NO_PROJECT]: { agents: [{ cwd: FOLDER, noProject: true }] },
    }
    const shown = withShownFolders(indexes)
    expect(shown[NO_PROJECT]?.agents[0]?.cwd).toBe(NO_PROJECT)
    expect(shown["/code/shop"]).toBe(indexes["/code/shop"])
  })

  test("is no project in a list of projects", () => {
    expect(normalizeStoredProjectList([NO_PROJECT, "/code/shop"])).toEqual([
      "/code/shop",
    ])
  })

  test("has its own greeting", () => {
    expect(greetingOf(NO_PROJECT)).toBe("What can I help you with?")
    expect(greetingOf("/code/shop")).toBe("What’s next for shop?")
  })
})
