// @vitest-environment jsdom
import { beforeEach, expect, test } from "vite-plus/test"

import {
  readRecentCommands,
  rememberCommand,
  withRecentGroup,
} from "./recent-commands"

beforeEach(() => localStorage.clear())

const groups: Array<[string, Array<{ id: string }>]> = [
  ["Agents", [{ id: "new" }, { id: "rename" }]],
  ["App", [{ id: "settings" }]],
]

test("the last command comes first, one time", () => {
  for (const id of ["new", "theme", "new"]) rememberCommand(id)
  expect(readRecentCommands()).toEqual(["new", "theme"])
})

test("broken storage means no recent commands", () => {
  localStorage.setItem("smith-recent-commands", "{")
  expect(readRecentCommands()).toEqual([])
})

test("recent commands move to a group on top", () => {
  expect(withRecentGroup(groups, ["settings", "gone", "rename"])).toEqual([
    ["Recent", [{ id: "settings" }, { id: "rename" }]],
    ["Agents", [{ id: "new" }]],
  ])
  expect(withRecentGroup(groups, ["gone"])).toEqual(groups)
})

test("at most five show", () => {
  const items = Array.from({ length: 9 }, (_, index) => ({ id: `${index}` }))
  const [recent] = withRecentGroup(
    [["All", items]],
    items.map(({ id }) => id)
  )
  expect(recent![1]).toHaveLength(5)
})
