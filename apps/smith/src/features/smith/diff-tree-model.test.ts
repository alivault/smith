import { describe, expect, it } from "vite-plus/test"

import { diffTreeRows, shortPreviousPath } from "./diff-tree-model"

const show = (paths: Array<string>, closed: Array<string> = []) =>
  diffTreeRows(paths, new Set(closed)).map((row) =>
    row.kind === "folder"
      ? `${"  ".repeat(row.depth)}${row.open ? "v" : ">"} ${row.name} (${row.fileCount})`
      : `${"  ".repeat(row.depth)}${row.name} #${row.index}`
  )

const PATHS = [
  "readme.md",
  "apps/web/src/b.ts",
  "apps/web/src/a10.ts",
  "apps/web/src/a2.ts",
  "apps/web/src/lib/x.ts",
  "docs/deep/er/one.md",
  "notes/",
]

describe("diffTreeRows", () => {
  it("puts folders first and joins folders with only one folder", () => {
    expect(show(PATHS)).toEqual([
      "v apps/web/src (4)",
      "  v lib (1)",
      "    x.ts #4",
      "  a2.ts #3",
      "  a10.ts #2",
      "  b.ts #1",
      "v docs/deep/er (1)",
      "  one.md #5",
      "notes/ #6",
      "readme.md #0",
    ])
  })

  it("leaves out what is in a closed folder", () => {
    expect(show(PATHS, ["apps/web/src", "docs/deep/er"])).toEqual([
      "> apps/web/src (4)",
      "> docs/deep/er (1)",
      "notes/ #6",
      "readme.md #0",
    ])
  })

  it("keeps two rows with the same path", () => {
    expect(show(["a.ts", "a.ts"])).toEqual(["a.ts #0", "a.ts #1"])
    expect(show([])).toEqual([])
  })
})

describe("shortPreviousPath", () => {
  it("is the name in the same folder, else the whole path", () => {
    expect(shortPreviousPath("src/new.ts", "src/old.ts")).toBe("old.ts")
    expect(shortPreviousPath("src/new.ts", "src/lib/old.ts")).toBe(
      "src/lib/old.ts"
    )
    expect(shortPreviousPath("new.ts", "src/old.ts")).toBe("src/old.ts")
  })
})
