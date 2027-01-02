import { describe, expect, it } from "vite-plus/test"

import {
  absoluteFilePath,
  canGoBack,
  canGoForward,
  cleanFileTreeHistory,
  collapseBreadcrumbs,
  fileTreeRoot,
  folderInCwd,
  followFile,
  goBack,
  goForward,
  pushFileTreeRoot,
  treeBreadcrumbs,
  type FileTreeHistory,
} from "./file-tree-nav"

const CWD = "/Users/ali/code/smith"

describe("file tree history", () => {
  it("starts at the agent's folder", () => {
    expect(fileTreeRoot(null, CWD)).toBe(CWD)
    expect(fileTreeRoot(null, `${CWD}/`)).toBe(CWD)
    expect(canGoBack(null)).toBe(false)
    expect(canGoForward(null)).toBe(false)
  })

  it("goes back and forward", () => {
    let history: FileTreeHistory | null = pushFileTreeRoot(
      null,
      CWD,
      "/Users/ali/code"
    )
    history = pushFileTreeRoot(history, CWD, "/Users/ali")
    expect(history).toEqual({
      entries: [CWD, "/Users/ali/code", "/Users/ali"],
      index: 2,
    })
    history = goBack(history)
    expect(fileTreeRoot(history, CWD)).toBe("/Users/ali/code")
    history = goBack(history)
    expect(fileTreeRoot(history, CWD)).toBe(CWD)
    expect(canGoBack(history)).toBe(false)
    expect(goBack(history)).toBe(history)
    history = goForward(history)
    expect(fileTreeRoot(history, CWD)).toBe("/Users/ali/code")
    expect(canGoForward(history)).toBe(true)
    history = goForward(history)
    expect(canGoForward(history)).toBe(false)
    expect(goForward(history)).toBe(history)
  })

  it("clears the forward list on a push after back", () => {
    let history: FileTreeHistory | null = pushFileTreeRoot(null, CWD, "/a")
    history = pushFileTreeRoot(history, CWD, "/b")
    history = goBack(goBack(history))
    history = pushFileTreeRoot(history, CWD, "/c")
    expect(history).toEqual({ entries: [CWD, "/c"], index: 1 })
    expect(canGoForward(history)).toBe(false)
  })

  it("does not add the current folder again", () => {
    const history = pushFileTreeRoot(null, CWD, "/a")
    expect(pushFileTreeRoot(history, CWD, "/a/")).toBe(history)
  })

  it("keeps the newest folders up to the cap", () => {
    let history: FileTreeHistory | null = null
    for (let index = 0; index < 60; index += 1)
      history = pushFileTreeRoot(history, CWD, `/f${index}`, 50)
    expect(history?.entries).toHaveLength(50)
    expect(history?.entries[0]).toBe("/f10")
    expect(history?.index).toBe(49)
    expect(fileTreeRoot(history, CWD)).toBe("/f59")
  })

  it("cleans a stored history", () => {
    expect(cleanFileTreeHistory(null)).toBeNull()
    expect(cleanFileTreeHistory({ entries: ["relative"] })).toBeNull()
    expect(cleanFileTreeHistory({ entries: ["/a/", "/b"], index: 9 })).toEqual({
      entries: ["/a", "/b"],
      index: 1,
    })
  })
})

describe("follow the opened file", () => {
  it("moves the tree to the folder of a file outside it", () => {
    const history = followFile(null, CWD, "/etc/ssh/sshd_config")
    expect(history).toEqual({ entries: [CWD, "/etc/ssh"], index: 1 })
    expect(fileTreeRoot(history, CWD)).toBe("/etc/ssh")
  })

  it("keeps the tree for a file inside it", () => {
    expect(followFile(null, CWD, "src/app.ts")).toBeNull()
    const history = pushFileTreeRoot(null, CWD, "/Users/ali/code")
    expect(followFile(history, CWD, "src/app.ts")).toBe(history)
    expect(followFile(history, CWD, "/Users/ali/code/notes.md")).toBe(history)
  })

  it("moves back into the project for a project file", () => {
    const history = pushFileTreeRoot(null, CWD, "/etc")
    const next = followFile(history, CWD, "src/lib/app.ts")
    expect(fileTreeRoot(next, CWD)).toBe(`${CWD}/src/lib`)
    expect(next?.entries).toEqual([CWD, "/etc", `${CWD}/src/lib`])
  })
})

describe("folder paths", () => {
  it("finds a folder in the agent's folder", () => {
    expect(folderInCwd(CWD, CWD)).toBe("")
    expect(folderInCwd(`${CWD}/src/lib`, CWD)).toBe("src/lib/")
    expect(folderInCwd("/Users/ali/code", CWD)).toBeNull()
    expect(folderInCwd(`${CWD}-other`, CWD)).toBeNull()
  })

  it("makes tab paths absolute", () => {
    expect(absoluteFilePath("src/app.ts", CWD)).toBe(`${CWD}/src/app.ts`)
    expect(absoluteFilePath("/etc/hosts", CWD)).toBe("/etc/hosts")
  })
})

describe("tree breadcrumbs", () => {
  it("shows the home folder as ~", () => {
    expect(treeBreadcrumbs("/Users/ali/code/smith/apps")).toEqual([
      { label: "~", path: "/Users/ali" },
      { label: "code", path: "/Users/ali/code" },
      { label: "smith", path: "/Users/ali/code/smith" },
      { label: "apps", path: "/Users/ali/code/smith/apps" },
    ])
    expect(treeBreadcrumbs("/home/ali")).toEqual([
      { label: "~", path: "/home/ali" },
    ])
    expect(treeBreadcrumbs("/srv/me/x", "/srv/me")).toEqual([
      { label: "~", path: "/srv/me" },
      { label: "x", path: "/srv/me/x" },
    ])
  })

  it("starts at / outside the home folder", () => {
    expect(treeBreadcrumbs("/etc/ssh")).toEqual([
      { label: "/", path: "/" },
      { label: "etc", path: "/etc" },
      { label: "ssh", path: "/etc/ssh" },
    ])
    expect(treeBreadcrumbs("/")).toEqual([{ label: "/", path: "/" }])
    expect(treeBreadcrumbs("/Users")).toEqual([
      { label: "/", path: "/" },
      { label: "Users", path: "/Users" },
    ])
  })

  it("collapses long paths in the middle", () => {
    const short = ["~", "a", "b", "c"]
    expect(collapseBreadcrumbs(short, 4)).toEqual({
      head: short,
      hidden: [],
      tail: [],
    })
    expect(collapseBreadcrumbs(["~", "a", "b", "c", "d", "e"], 4)).toEqual({
      head: ["~"],
      hidden: ["a", "b", "c"],
      tail: ["d", "e"],
    })
  })
})

it("starts the breadcrumbs at a named folder and hides its parents", () => {
  const named = { label: "No project", path: "/Users/ali/.smith/no-project/12" }
  const labels = (folder: string) =>
    treeBreadcrumbs(folder, undefined, named).map((crumb) => crumb.label)

  expect(labels(named.path)).toEqual(["No project"])
  expect(labels(`${named.path}/src`)).toEqual(["No project", "src"])
  expect(labels("/Users/ali/code")).toEqual(["~", "code"])
})
