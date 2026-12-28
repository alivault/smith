import { describe, expect, test } from "vite-plus/test"

import {
  projectHues,
  stripGroups,
  stripProjectStatus,
  stripStatusText,
} from "./sidebar-strip-model"

const none = { waiting: 0, done: 0, working: 0, pending: 0 }

describe("stripProjectStatus", () => {
  test("shows what needs you before what works", () => {
    expect(
      stripProjectStatus({ ...none, waiting: 1, done: 1, working: 2 })
    ).toBe("waiting")
    expect(stripProjectStatus({ ...none, done: 1, working: 2 })).toBe("done")
    expect(stripProjectStatus({ ...none, working: 2 })).toBe("working")
  })
  test("has no dot for idle agents and agents that wait for a job", () => {
    expect(stripProjectStatus(none)).toBeNull()
    expect(stripProjectStatus({ ...none, pending: 1 })).toBeNull()
  })
})

test("stripStatusText names each state", () => {
  expect(stripStatusText(none)).toBe("")
  expect(stripStatusText({ ...none, waiting: 1, done: 2, working: 3 })).toBe(
    "1 waiting for you, 2 done, 3 working"
  )
})

describe("stripGroups", () => {
  const labels = new Map([
    ["local", "Mac"],
    ["m_1234", "Server"],
  ])
  const local = { machineId: "local", projects: ["/b", "/a"] }
  const remote = { machineId: "m_1234", projects: ["/c"] }
  test("keeps the order and labels the machines", () => {
    expect(stripGroups([remote, local], labels)).toEqual([
      { source: remote, machineLabel: "Server" },
      { source: local, machineLabel: "Mac" },
    ])
  })
  test("skips a machine without projects, and then needs no label", () => {
    expect(
      stripGroups([local, { machineId: "m_1234", projects: [] }], labels)
    ).toEqual([{ source: local, machineLabel: "" }])
  })
})

describe("projectHues", () => {
  const paths = Array.from({ length: 7 }, (_, index) => `/code/${index}`)
  test("gives seven projects seven colors, then repeats", () => {
    const hues = projectHues([{ machineId: "local", projects: paths }])
    expect(new Set(hues.values()).size).toBe(7)
    expect(
      projectHues([{ machineId: "local", projects: [...paths, "/code/7"] }])
        .size
    ).toBe(8)
  })
  test("does not depend on the order", () => {
    const local = { machineId: "local", projects: paths.slice(0, 4) }
    const remote = { machineId: "m_1", projects: ["/code/0", "/work"] }
    const reversed = [...local.projects].reverse()
    expect(projectHues([remote, { ...local, projects: reversed }])).toEqual(
      projectHues([local, remote])
    )
  })
})
