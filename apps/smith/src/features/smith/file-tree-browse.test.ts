import { describe, expect, it } from "vite-plus/test"

import {
  browseTreeRows,
  compareBrowseTreeRows,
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

  it("orders whole paths: folders, files, hidden entries, state rows", () => {
    const paths = [
      ".git/Loading…",
      "… 3 more not shown",
      "b.txt",
      "src/Loading…",
      ".env",
      "docs/b.md",
      "docs/a/Loading…",
      "empty/",
    ]
    const entry = (path: string) => ({
      segments: path.split("/").filter(Boolean),
      isDirectory: path.endsWith("/"),
    })
    expect(
      paths.toSorted((left, right) =>
        compareBrowseTreeRows(entry(left), entry(right))
      )
    ).toEqual([
      "docs/a/Loading…",
      "docs/b.md",
      "empty/",
      "src/Loading…",
      "b.txt",
      ".git/Loading…",
      ".env",
      "… 3 more not shown",
    ])
  })
})

describe("treeAncestorFolders", () => {
  it("lists the folders above a file", () => {
    expect(treeAncestorFolders("a/b/c.txt")).toEqual(["", "a/", "a/b/"])
    expect(treeAncestorFolders("")).toEqual([""])
  })
})
