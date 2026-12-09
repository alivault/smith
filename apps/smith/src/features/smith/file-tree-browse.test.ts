import { describe, expect, it } from "vite-plus/test"

import {
  browseTreeRank,
  browseTreeRows,
  isTreePlaceholderName,
  treeAncestorFolders,
  type TreeFolderState,
} from "./file-tree-browse"

describe("browseTreeRows", () => {
  it("shows unloaded folders with a Loading row", () => {
    const rows = browseTreeRows(
      new Map<string, TreeFolderState>([
        [
          "",
          {
            entries: [
              { name: "src", kind: "directory" },
              { name: "notes.md", kind: "file" },
              { name: "socket", kind: "other" },
            ],
          },
        ],
      ])
    )
    expect(rows.paths).toEqual(["src/Loading…", "notes.md", "socket"])
    expect([...rows.files]).toEqual(["notes.md"])
    expect(rows.unloaded).toEqual(["src/"])
  })

  it("adds loaded, empty, failed, and capped folders", () => {
    const rows = browseTreeRows(
      new Map<string, TreeFolderState>([
        [
          "",
          {
            entries: [
              { name: "a", kind: "directory" },
              { name: "empty", kind: "directory" },
              { name: "locked", kind: "directory" },
            ],
            truncated: 1200,
          },
        ],
        ["a/", { entries: [{ name: "x.ts", kind: "file" }] }],
        ["empty/", { entries: [] }],
        ["locked/", { error: "Permission denied: /root/locked" }],
      ])
    )
    expect(rows.paths).toEqual([
      "a/x.ts",
      "empty/",
      "locked/⚠ Permission denied",
      `… ${(1200).toLocaleString()} more not shown`,
    ])
    expect(rows.unloaded).toEqual([])
    expect(rows.paths.every((path) => !path.includes("//"))).toBe(true)
  })

  it("marks the state rows", () => {
    expect(isTreePlaceholderName("Loading…")).toBe(true)
    expect(isTreePlaceholderName("⚠ Permission denied")).toBe(true)
    expect(isTreePlaceholderName("app.ts")).toBe(false)
  })

  it("puts hidden entries and state rows last", () => {
    const names: Array<[string, boolean]> = [
      [".git", true],
      ["Loading…", false],
      ["b.txt", false],
      [".env", false],
      ["src", true],
    ]
    expect(
      names
        .toSorted(
          ([left, leftDir], [right, rightDir]) =>
            browseTreeRank(left, leftDir) - browseTreeRank(right, rightDir)
        )
        .map(([name]) => name)
    ).toEqual(["src", "b.txt", ".git", ".env", "Loading…"])
  })
})

describe("treeAncestorFolders", () => {
  it("lists the folders above a file", () => {
    expect(treeAncestorFolders("a/b/c.txt")).toEqual(["", "a/", "a/b/"])
    expect(treeAncestorFolders("")).toEqual([""])
  })
})
