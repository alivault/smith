import { describe, expect, it } from "vite-plus/test"

import { unwrapMarkdown } from "@/lib/markdown-unwrap"

describe("unwrapMarkdown", () => {
  it("joins wrapped paragraphs and list items with a space", () => {
    const source = [
      "## What went wrong",
      "",
      "- **The cause.** It passed every test.",
      "  Production allowed only 24 hours.",
      "- **Why it hurt more.** The rollback removed the whole release, because a release",
      "  ships everyone's work at once.",
      "",
      "Our setup makes this likely. Each environment runs different code, so a test on",
      "dev or K2 does not prove much.",
      "",
      "1. **Backend first.** A web change waits.",
      "   That change must work too.",
      "2. **Say it.**",
    ].join("\n")
    expect(unwrapMarkdown(source)).toBe(
      [
        "## What went wrong",
        "",
        "- **The cause.** It passed every test. Production allowed only 24 hours.",
        "- **Why it hurt more.** The rollback removed the whole release, because a release ships everyone's work at once.",
        "",
        "Our setup makes this likely. Each environment runs different code, so a test on dev or K2 does not prove much.",
        "",
        "1. **Backend first.** A web change waits. That change must work too.",
        "2. **Say it.**",
      ].join("\n")
    )
  })

  it("keeps code, tables, quotes, headings, and hard breaks", () => {
    const source = [
      "Text before",
      "| a | b |",
      "|---|---|",
      "| 1 | 2 |",
      "",
      "```ts",
      "const a = 1",
      "const b = 2",
      "```",
      "> one",
      "> two",
      "line with break  ",
      "next line",
      "# Title",
      "after title",
      "more",
    ].join("\n")
    expect(unwrapMarkdown(source)).toBe(
      [
        "Text before",
        "| a | b |",
        "|---|---|",
        "| 1 | 2 |",
        "",
        "```ts",
        "const a = 1",
        "const b = 2",
        "```",
        "> one",
        "> two",
        "line with break  ",
        "next line",
        "# Title",
        "after title more",
      ].join("\n")
    )
  })
})
