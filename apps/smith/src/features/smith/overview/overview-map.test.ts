import { describe, expect, test } from "vite-plus/test"

import {
  overviewCounts,
  overviewDraftNode,
  overviewForest,
  overviewNodeKeyOfReference,
  MAX_FINISHED_SUBAGENTS,
  type OverviewNode,
} from "@/features/smith/overview/overview-forest"
import {
  OverviewLayout,
  type OverviewPlace,
} from "@/features/smith/overview/overview-layout"
import type {
  MachineAgentSummary,
  MachineInfo,
} from "@/features/smith/machine-store"

const VIEW = { width: 1200, height: 800 }

function agent(
  id: string,
  change: Partial<MachineAgentSummary> = {}
): MachineAgentSummary {
  return {
    id,
    title: id,
    cwd: "/p",
    project: "/p",
    busy: false,
    needsInput: false,
    ...change,
  }
}

function machine(
  agents: Array<MachineAgentSummary>,
  change: Partial<MachineInfo> = {}
): Pick<MachineInfo, "id" | "label" | "enabled" | "state" | "summary"> {
  return {
    id: "local",
    label: "Mac",
    enabled: true,
    state: "online",
    summary: { hostname: "h", version: "1", projects: [], agents },
    ...change,
  }
}

const titles = (nodes: ReadonlyArray<OverviewNode>): Array<unknown> =>
  nodes.map((node) =>
    node.children.length > 0 ? [node.title, titles(node.children)] : node.title
  )

const overlaps = (places: ReadonlyArray<OverviewPlace>) =>
  places.some((left, index) =>
    places
      .slice(index + 1)
      .some(
        (right) =>
          left.x < right.x + right.width &&
          right.x < left.x + left.width &&
          left.y < right.y + right.height &&
          right.y < left.y + left.height
      )
  )

describe("who is on the map", () => {
  test("a pinned agent is always there, also when it is done and read", () => {
    const agents = [
      agent("s1"),
      agent("s2"),
      agent("s3", { parent: "s2" }),
      agent("s4"),
      agent("s5", { parent: "s4" }),
    ]
    const pins = new Set(["local\npath:smith:s1", "local\npath:smith:s5"])
    expect(titles(overviewForest([machine(agents)]))).toEqual([])
    expect(titles(overviewForest([machine(agents)], pins))).toEqual([
      "s1",
      ["s4", ["s5"]],
    ])
    expect(overviewForest([machine(agents, { id: "m_1" })], pins)).toEqual([])
    const unread = agent("s6", { unread: true })
    expect(
      titles(overviewForest([machine([...agents, unread])], pins))
    ).toEqual(["s6", "s1", ["s4", ["s5"]]])
  })

  test("an agent names its project and its other machine, a subagent only another project", () => {
    const agents = [
      agent("s1", { project: "/code/app", cwd: "/worktrees/app-1" }),
      agent("s2", { parent: "s1", project: "/code/app", busy: true }),
      agent("s3", { parent: "s1", project: "/code/site", busy: true }),
    ]
    const facts = ({
      project,
      machineLabel,
      isInOtherProject,
    }: OverviewNode) => [project, machineLabel, isInOtherProject]

    const [here] = overviewForest([machine(agents)])
    expect([here!, ...here!.children].map(facts)).toEqual([
      ["/code/app", "", false],
      ["/code/app", "", false],
      ["/code/site", "", true],
    ])
    const [there] = overviewForest([
      machine(agents, { id: "m_1", label: "server" }),
    ])
    expect(facts(there!)).toEqual(["/code/app", "server", false])
  })

  test("an unsent draft is a quiet card that no count includes", () => {
    const draft = overviewDraftNode({
      machineId: "m_1",
      machineLabel: "server",
      project: "/code/app",
      text: "Fix the **login**",
    })
    expect(draft).toMatchObject({
      kind: "draft",
      key: "m_1/draft//code/app",
      title: "Fix the login",
      project: "/code/app",
    })
    expect(overviewCounts([draft])).toEqual({
      working: 0,
      asks: 0,
      unread: 0,
      jobs: 0,
    })
  })

  test("agents that work, ask, are unread or run a job, and no quiet ones", () => {
    const forest = overviewForest([
      machine([
        agent("s1"),
        agent("s2", { busy: true }),
        agent("s3", { unread: true }),
        agent("s4", { needsInput: true, question: "Which one?" }),
        agent("s5", { jobs: [{ id: "j", name: "Build", state: "running" }] }),
        agent("s6", { jobs: [{ id: "j", name: "Old", state: "failed" }] }),
      ]),
      machine([agent("s7", { busy: true })], { id: "m_1" }),
      machine([agent("s8", { busy: true })], { id: "m_2", state: "offline" }),
    ])
    expect(titles(forest)).toEqual(["s4", "s2", "s7", ["s5", ["Build"]], "s3"])
    expect(forest[0]?.text).toBe("Which one?")
    expect(overviewCounts(forest)).toEqual({
      working: 2,
      asks: 1,
      unread: 1,
      jobs: 1,
    })
  })

  test("a quiet parent of a working subagent, but not one of an unread subagent", () => {
    expect(
      titles(
        overviewForest([
          machine([
            agent("s1"),
            agent("s2", { parent: "s1" }),
            agent("s3", { parent: "s2", busy: true }),
            agent("s4"),
            agent("s5", { parent: "s4", unread: true }),
          ]),
        ])
      )
    ).toEqual([["s1", [["s2", ["s3"]]]]])
  })

  test("only the newest finished subagents, and a count for the rest", () => {
    const finished = Array.from({ length: 30 }, (_, index) =>
      agent(`s${index + 10}`, { parent: "s1", lastMessageAt: index })
    )
    const [root] = overviewForest([
      machine([
        agent("s1", { busy: true }),
        agent("s2", { parent: "s1", busy: true }),
        ...finished,
      ]),
    ])
    expect(root?.children).toHaveLength(MAX_FINISHED_SUBAGENTS + 2)
    expect(root?.children[0]?.title).toBe("s2")
    expect(root?.children.at(-1)?.title).toBe("22 more finished")
  })

  test("a message names agents of its own or another machine", () => {
    expect(overviewNodeKeyOfReference("local", "s1")).toBe("local/s1")
    expect(overviewNodeKeyOfReference("local", "m_1:s2")).toBe("m_1/s2")
  })
})

describe("places on the map", () => {
  const tree = (id: string, count: number) => [
    agent(id, { busy: true }),
    ...Array.from({ length: count }, (_, index) =>
      agent(`${id}${index + 1}`, { parent: id, busy: true })
    ),
  ]

  test("nothing overlaps and all is inside the bounds", () => {
    const { places, bounds } = new OverviewLayout().scene(
      overviewForest([
        machine([
          ...tree("s1", 12),
          ...tree("s2", 3),
          ...tree("s3", 7),
          ...tree("s4", 1),
          agent("s11x", { parent: "s11", busy: true }),
          ...Array.from({ length: 9 }, (_, index) =>
            agent(`s90${index}`, { unread: true })
          ),
        ]),
      ]),
      VIEW
    )
    expect(places).toHaveLength(37)
    expect(overlaps(places)).toBe(false)
    for (const place of places) {
      expect(place.x).toBeGreaterThanOrEqual(0)
      expect(place.y).toBeGreaterThanOrEqual(0)
      expect(place.x + place.width).toBeLessThanOrEqual(bounds.width)
      expect(place.y + place.height).toBeLessThanOrEqual(bounds.height)
    }
  })

  test("a subagent is to the right of its parent", () => {
    const { places } = new OverviewLayout().scene(
      overviewForest([machine(tree("s1", 2))]),
      VIEW
    )
    const [root, ...children] = places
    for (const child of children) {
      expect(child.parentKey).toBe("local/s1")
      expect(child.x).toBeGreaterThan(root!.x + root!.width)
    }
  })

  test("cards keep their place when another one comes or goes, or changes", () => {
    const layout = new OverviewLayout()
    const cards = (ids: Array<string>, busy?: string) =>
      layout.scene(
        overviewForest([
          machine(
            ids.map((id) =>
              agent(id, {
                unread: true,
                ...(id === busy ? { busy: true } : {}),
              })
            )
          ),
        ]),
        VIEW
      ).places
    const at = (places: ReadonlyArray<OverviewPlace>, id: string) => {
      const place = places.find(({ node }) => node.agentId === id)
      return [place?.x, place?.y]
    }
    const before = cards(["s1", "s2", "s3", "s4", "s5"])
    const after = cards(["s1", "s3", "s4", "s5"], "s5")
    for (const id of ["s1", "s3", "s4", "s5"])
      expect(at(after, id)).toEqual(at(before, id))
    const withNew = cards(["s1", "s3", "s4", "s5", "s6"], "s5")
    expect(at(withNew, "s6")).toEqual(at(before, "s2"))
  })

  test("trees stay in their stack when one grows", () => {
    const layout = new OverviewLayout()
    const scene = (count: number) =>
      layout.scene(
        overviewForest([
          machine([...tree("s1", 6), ...tree("s2", 6), ...tree("s3", count)]),
        ]),
        VIEW
      ).places
    const xs = (places: ReadonlyArray<OverviewPlace>) =>
      places.filter((place) => place.isRoot).map((place) => place.x)
    expect(xs(scene(4))).toEqual(xs(scene(3)))
  })
})
