// @vitest-environment jsdom
import type { MouseEvent } from "react"
import { describe, expect, test, vi } from "vite-plus/test"

import type { GhRepo } from "@/lib/smith/api"
import {
  conversationGitHubItem,
  openConversationGitHubLink,
} from "./conversation-github-link"

const repo: GhRepo = {
  available: true,
  nameWithOwner: "Acme/shop",
  url: "https://github.com/Acme/shop",
  viewerLogin: "me",
  viewerCanWrite: true,
}
const root = "https://github.com/acme/Shop"

describe("conversationGitHubItem", () => {
  test("pull requests and issues of this repository", () => {
    const pr = { kind: "pr", number: 12 }
    for (const end of ["", "/", "/files", "/files#r1", "/checks?x=1", "#c-3"])
      expect(conversationGitHubItem(`${root}/pull/12${end}`, repo)).toEqual(pr)
    expect(conversationGitHubItem(`${root}/issues/7#c-1`, repo)).toEqual({
      kind: "issue",
      number: 7,
    })
  })

  test("other links stay in the browser", () => {
    for (const href of [
      `${root}/pull/12/commits/abc123`,
      `${root}/pull/new/branch`,
      `${root}/issues`,
      `${root}/actions/runs/5`,
      `${root}-two/pull/12`,
      "https://github.com/other/shop/pull/12",
      "https://example.com/acme/shop/pull/12",
      "/pull/12",
    ])
      expect(conversationGitHubItem(href, repo)).toBeUndefined()
    expect(conversationGitHubItem(`${root}/pull/12`, undefined)).toBeUndefined()
    expect(
      conversationGitHubItem(`${root}/pull/12`, {
        available: false,
        reason: "no gh",
      })
    ).toBeUndefined()
  })
})

test("only a plain click opens the GitHub tab", () => {
  const row = document.createElement("div")
  row.innerHTML = `<a href="${root}/pull/12"><b>#12</b></a>`
  const click = (more: Partial<MouseEvent> = {}) => {
    const open = vi.fn()
    const preventDefault = vi.fn()
    openConversationGitHubLink(
      {
        isTrusted: true,
        defaultPrevented: false,
        button: 0,
        target: row.querySelector("b"),
        currentTarget: row,
        preventDefault,
        ...more,
      } as unknown as MouseEvent,
      repo,
      open
    )
    expect(preventDefault).toHaveBeenCalledTimes(open.mock.calls.length)
    return open.mock.calls
  }
  expect(click()).toEqual([[{ kind: "pr", number: 12 }]])
  expect(click({ metaKey: true })).toEqual([])
  expect(click({ ctrlKey: true })).toEqual([])
  expect(click({ button: 1 })).toEqual([])
  expect(click({ defaultPrevented: true })).toEqual([])
})
