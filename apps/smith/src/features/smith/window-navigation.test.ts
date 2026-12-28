import { describe, expect, test } from "vite-plus/test"

import {
  stepsToAgent,
  stepsToPage,
  type WindowPlace,
} from "./window-navigation"

const at = (agentId?: string, page?: "inbox", machineId = "local") =>
  ({ machineId, agentId, page }) satisfies WindowPlace

describe("to an agent", () => {
  test("a new entry; nothing when it shows already", () => {
    expect(stepsToAgent(at("a"), at("b"))).toEqual([
      { place: at("b"), replace: false },
    ])
    expect(stepsToAgent(at("a"), at("a"))).toEqual([])
    expect(stepsToAgent(at(), at())).toEqual([])
  })
  test("ends the page, also for the agent behind it and a new agent", () => {
    expect(stepsToAgent(at("a", "inbox"), at("a"))).toEqual([
      { place: at("a"), replace: false },
    ])
    expect(stepsToAgent(at("a", "inbox"), at())).toEqual([
      { place: at(), replace: false },
    ])
  })
  test("Back returns to the page, over the agent that opened", () => {
    expect(
      stepsToAgent(at("a", "inbox"), at("b", undefined, "m_1234"))
    ).toEqual([
      { place: at("b", "inbox", "m_1234"), replace: true },
      { place: at("b", undefined, "m_1234"), replace: false },
    ])
  })
  test("the page stays when the shell follows its own agent", () => {
    const follow = { replace: true }
    expect(stepsToAgent(at(undefined, "inbox"), at("a"), follow)).toEqual([
      { place: at("a", "inbox"), replace: true },
    ])
    expect(stepsToAgent(at("a"), at(), follow)).toEqual([
      { place: at(), replace: true },
    ])
    expect(stepsToAgent(at("a", "inbox"), at("a"), follow)).toEqual([])
  })
})

test("a page goes in front of the agent, one time", () => {
  expect(stepsToPage(at("a"), "inbox")).toEqual([
    { place: at("a", "inbox"), replace: false },
  ])
  expect(stepsToPage(at("a", "inbox"), "inbox")).toEqual([])
})
