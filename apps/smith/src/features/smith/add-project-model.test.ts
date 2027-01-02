import { describe, expect, test } from "vite-plus/test"

import {
  machinesToSearch,
  machinesWithPath,
  projectGroups,
  typedFolders,
  type FolderMachine,
  type MachinePathCheck,
} from "@/features/smith/add-project-model"

const SERVER: FolderMachine = {
  id: "m_server",
  label: "server",
  online: true,
  projects: ["/Users/ali/work", "/Users/ali/movie-agent"],
  hiddenUntilSearched: [],
}
const LAPTOP: FolderMachine = {
  id: "local",
  label: "M1 Max",
  online: true,
  projects: ["/Users/Ali/code/smith", "/Users/Ali/work"],
  hiddenUntilSearched: [],
}
const ASLEEP: FolderMachine = {
  id: "m_6",
  label: "M6",
  online: false,
  projects: ["/Users/Ali/code/tiny-ios"],
  hiddenUntilSearched: [],
}
const ALL = [SERVER, LAPTOP, ASLEEP]

const found = (query: string, machines = ALL) =>
  projectGroups(machines, query).map(({ machine, projects }) => [
    machine.label,
    projects.length,
  ])

const check = (
  machineId: string,
  exists: boolean,
  canCreate = !exists
): MachinePathCheck => ({ machineId, exists, canCreate })

const typed = (query: string, checks?: Array<MachinePathCheck>) =>
  typedFolders(ALL, query, checks).folders.map(({ machine, state }) => [
    machine.label,
    state,
  ])

describe("the projects of all machines", () => {
  test("are listed by machine, the shown one first", () => {
    expect(found("")).toEqual([
      ["server", 2],
      ["M1 Max", 2],
      ["M6", 1],
    ])
    expect(found("work")).toEqual([
      ["server", 1],
      ["M1 Max", 1],
    ])
  })

  test("folders that are not in the sidebar come after all projects", () => {
    const machine = { ...SERVER, listedLast: ["/Users/ali/work"] }
    expect(found("", [machine, LAPTOP])).toEqual([
      ["server", 1],
      ["M1 Max", 2],
      ["server", 1],
    ])
  })

  test("an open project can stay hidden until a search", () => {
    const machine = { ...LAPTOP, hiddenUntilSearched: ["/Users/Ali/work"] }
    expect(found("", [machine])).toEqual([["M1 Max", 1]])
    expect(found("work", [machine])).toEqual([["M1 Max", 1]])
  })
})

describe("where folders are searched", () => {
  test("a word is searched on online machines without a project of that name", () => {
    expect(machinesToSearch(ALL, "smith")).toEqual(["m_server"])
    expect(machinesToSearch(ALL, "nothing")).toEqual(["m_server", "local"])
    expect(machinesToSearch(ALL, "~/smith")).toEqual([])
  })

  test("a path is completed everywhere, a relative one only here", () => {
    expect(machinesWithPath(ALL, "~/co")).toEqual(["m_server", "local"])
    expect(machinesWithPath(ALL, "./co")).toEqual(["m_server"])
    expect(machinesWithPath(ALL, "co")).toEqual([])
  })
})

describe("a typed path", () => {
  test("is added on each machine that has it", () => {
    expect(
      typed("~/code/x", [check("m_server", true), check("local", true)])
    ).toEqual([
      ["server", "add"],
      ["M1 Max", "add"],
    ])
    expect(
      typed("~/code/x", [check("m_server", false), check("local", true)])
    ).toEqual([["M1 Max", "add"]])
  })

  test("is created only when no machine has it", () => {
    expect(
      typed("~/code/x", [check("m_server", false), check("local", false)])
    ).toEqual([
      ["server", "create"],
      ["M1 Max", "create"],
    ])
    expect(
      typed("~/code/smith", [check("m_server", false), check("local", true)])
    ).toEqual([])
  })

  test("says once why it cannot be used", () => {
    expect(
      typed("/x", [
        check("m_server", false, false),
        check("local", false, false),
      ])
    ).toEqual([["server", "blocked"]])
  })

  test("is for the shown machine until the check is done", () => {
    expect(typed("~/code/x")).toEqual([["server", "add"]])
    expect(typed("~/code/smith")).toEqual([])
  })
})
