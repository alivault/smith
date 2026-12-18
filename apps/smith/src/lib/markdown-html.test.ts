import { describe, expect, it } from "vite-plus/test"

import { markdownToHtml } from "@/lib/markdown-html"

describe("markdownToHtml", () => {
  it("keeps wrapped lines of a list item and a paragraph as spaces", () => {
    const html = markdownToHtml(
      [
        "- **The cause.** Dev allowed them, so it passed every test.",
        "  Production allowed only 24 hours.",
        "",
        "Our setup makes this likely. Each environment runs",
        "different code.",
      ].join("\n")
    )
    expect(html.startsWith('<meta charset="utf-8">')).toBe(true)
    expect(html).toContain(
      "<li><strong>The cause.</strong> Dev allowed them, so it passed every test.\nProduction allowed only 24 hours.</li>"
    )
    // A newline in HTML text is a space; no <br> forces a hard break.
    expect(html).toContain(
      "<p>Our setup makes this likely. Each environment runs\ndifferent code.</p>"
    )
    expect(html).not.toContain("<br")
  })

  it("renders GitHub Markdown and drops raw HTML", () => {
    const html = markdownToHtml(
      "| a | b |\n| - | - |\n| 1 | 2 |\n\n~~old~~ <script>x</script>"
    )
    expect(html).toContain("<table>")
    expect(html).toContain("<del>old</del>")
    expect(html).not.toContain("<script>")
  })
})
