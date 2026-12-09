import { describe, expect, it } from "vite-plus/test"

import {
  firstUiShow,
  parseUiShowEvent,
  uiShowPlan,
  type UiShowEvent,
} from "@/features/smith/ui-show"

const event = (fields: Partial<UiShowEvent>): UiShowEvent => ({
  type: "ui_show",
  id: "e1",
  machineId: "local",
  ...fields,
})

describe("uiShowPlan", () => {
  it("goes to an agent on another machine", () => {
    expect(
      uiShowPlan(event({ machineId: "m1", agentId: "s4", project: "/p" }), {
        machineId: "local",
        agentId: "s1",
      })
    ).toEqual({
      navigate: { machineId: "m1", agentId: "s4" },
      reveal: { machineId: "m1", project: "/p", highlight: false },
    })
  })

  it("goes to another agent of the shown machine", () => {
    expect(
      uiShowPlan(event({ agentId: "s4" }), { machineId: "local" })
    ).toEqual({ navigate: { machineId: "local", agentId: "s4" } })
  })

  it("does not navigate to the agent that shows", () => {
    expect(
      uiShowPlan(event({ agentId: "s4", project: "/p" }), {
        machineId: "local",
        agentId: "s4",
      })
    ).toEqual({
      reveal: { machineId: "local", project: "/p", highlight: false },
    })
  })

  it("opens and highlights a project without a route change", () => {
    expect(
      uiShowPlan(event({ machineId: "m1", project: "/p" }), {
        machineId: "local",
        agentId: "s1",
      })
    ).toEqual({
      reveal: { machineId: "m1", project: "/p", highlight: true },
    })
  })
})

describe("parseUiShowEvent", () => {
  it("reads a ui_show event", () => {
    expect(
      parseUiShowEvent({
        type: "ui_show",
        id: "e2",
        machineId: "local",
        project: "/p",
        extra: 1,
      })
    ).toEqual({ type: "ui_show", id: "e2", machineId: "local", project: "/p" })
  })

  it("refuses other events and events without a target", () => {
    expect(parseUiShowEvent({ type: "machines" })).toBeUndefined()
    expect(
      parseUiShowEvent({ type: "ui_show", id: "e3", machineId: "local" })
    ).toBeUndefined()
    expect(parseUiShowEvent(null)).toBeUndefined()
  })
})

describe("firstUiShow", () => {
  it("follows each event one time", () => {
    expect(firstUiShow("once")).toBe(true)
    expect(firstUiShow("once")).toBe(false)
  })
})
