import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test"

import {
  rememberStoredPromptDraft,
  storedNewAgentDrafts,
} from "@/lib/smith/storage"

beforeEach(() => {
  const values = new Map<string, string>()
  const sessionStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  }
  vi.stubGlobal("window", { sessionStorage })
  vi.stubGlobal("sessionStorage", sessionStorage)
})
afterEach(() => vi.unstubAllGlobals())

test("only unsent text for a new agent in a project is a draft, per machine", () => {
  rememberStoredPromptDraft("local", { cwd: "/code/app" }, "Fix it")
  rememberStoredPromptDraft("local", { cwd: "/code/blank" }, "  ")
  rememberStoredPromptDraft("local", { agentId: "s1" }, "An answer")
  rememberStoredPromptDraft("local", {}, "No project")
  rememberStoredPromptDraft("m_abcd", { cwd: "/srv/app" }, "Deploy it")

  expect(storedNewAgentDrafts("local")).toEqual([
    { project: "/code/app", text: "Fix it" },
  ])
  expect(storedNewAgentDrafts("m_abcd")).toEqual([
    { project: "/srv/app", text: "Deploy it" },
  ])

  rememberStoredPromptDraft("local", { cwd: "/code/app" }, "")
  expect(storedNewAgentDrafts("local")).toEqual([])
})

test("a draft without a project is a draft too", () => {
  rememberStoredPromptDraft("local", { cwd: "no-project" }, "Why?")
  expect(storedNewAgentDrafts("local")).toEqual([
    { project: "no-project", text: "Why?" },
  ])
})
