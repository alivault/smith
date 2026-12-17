import { describe, expect, it } from "vite-plus/test"

import {
  issueRefPattern,
  linearIssueFromHref,
  remarkLinearIssues,
  splitIssueRefs,
} from "@/lib/smith/linear-links"

describe("Linear issue links", () => {
  it("reads the identifier of Linear issue URLs only", () => {
    expect(
      linearIssueFromHref("https://linear.app/acme/issue/ENG-12/fix-it")
    ).toBe("ENG-12")
    expect(linearIssueFromHref("https://linear.app/acme/issue/eng-12")).toBe(
      "ENG-12"
    )
    expect(linearIssueFromHref("https://example.com/issue/ENG-12")).toBe(
      undefined
    )
    expect(linearIssueFromHref("https://linear.app/acme/project/x")).toBe(
      undefined
    )
  })

  it("finds identifiers of the workspace's team keys only", () => {
    const pattern = issueRefPattern(["ENG", "DES"])
    expect(splitIssueRefs("See ENG-12 and DES-3, not ABC-1.", pattern)).toEqual(
      [
        { text: "See " },
        { identifier: "ENG-12", text: "ENG-12" },
        { text: " and " },
        { identifier: "DES-3", text: "DES-3" },
        { text: ", not ABC-1." },
      ]
    )
    // Not inside other words, paths, or longer IDs.
    expect(splitIssueRefs("XENG-12 a/ENG-12 ENG-12-b #ENG-1", pattern)).toEqual(
      [{ text: "XENG-12 a/ENG-12 ENG-12-b #ENG-1" }]
    )
    expect(issueRefPattern([])).toBe(null)
    expect(splitIssueRefs("ENG-1", null)).toEqual([{ text: "ENG-1" }])
  })

  it("makes links in text, not in code or links", () => {
    const tree = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            { type: "text", value: "Fix ENG-12 now" },
            { type: "inlineCode", value: "ENG-13" },
            {
              type: "link",
              url: "https://x",
              children: [{ type: "text", value: "ENG-14" }],
            },
          ],
        },
      ],
    }
    remarkLinearIssues({ keys: ["ENG"], urlKey: "acme" })(tree)
    expect(tree.children[0]!.children).toEqual([
      { type: "text", value: "Fix " },
      {
        type: "link",
        url: "https://linear.app/acme/issue/ENG-12",
        children: [{ type: "text", value: "ENG-12" }],
      },
      { type: "text", value: " now" },
      { type: "inlineCode", value: "ENG-13" },
      {
        type: "link",
        url: "https://x",
        children: [{ type: "text", value: "ENG-14" }],
      },
    ])
  })
})
