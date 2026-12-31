import { expect, test } from "vite-plus/test"

import { applyListUpdate, sameEntries } from "./list-changes"

const list = {
  cursor: "a.4",
  agents: [{ id: "s1", title: "One" }, { id: "s2" }, { id: "s3" }],
}

test("a change replaces its agent and keeps the others as they are", () => {
  const next = applyListUpdate(list, {
    cursor: "a.5",
    changed: [{ id: "s4" }, { id: "s1", title: "First" }],
    removed: ["s2"],
  })
  expect(next).toEqual({
    cursor: "a.5",
    agents: [{ id: "s4" }, { id: "s1", title: "First" }, { id: "s3" }],
  })
  expect(next.agents[2]).toBe(list.agents[2])
})

test("an answer that arrives late does not bring old agents back", () => {
  const late = { cursor: "a.3", changed: [{ id: "s2" }], removed: ["s1"] }
  expect(applyListUpdate(list, late)).toBe(list)
  expect(applyListUpdate(list, { cursor: "a.4", agents: [] })).toBe(list)
})

test("a server that started again sends the full list", () => {
  const update = { cursor: "b.0", agents: [{ id: "s9" }] }
  expect(applyListUpdate(list, update)).toEqual(update)
})

test("equal agents are the same, also with new objects", () => {
  const jobs = () => [{ id: "s1", jobs: [{ state: "running" }] }]
  expect(sameEntries(jobs(), jobs())).toBe(true)
  expect(sameEntries(jobs(), [{ id: "s1", jobs: [] }])).toBe(false)
  expect(
    sameEntries<object>([{ id: "s1" }], [{ id: "s1", unread: true }])
  ).toBe(false)
})
