import { describe, expect, it } from "vite-plus/test"

import {
  createAppShellSidebarStore,
  mergeSidebarAgentStatusMap,
} from "@/features/smith/app-shell-sidebar-store"
import type { AgentStatusEvent } from "@/lib/smith/api"

const at = (minute: number) => `2026-01-01T10:0${minute}:00.000Z`

/** A store with one agent; `load` replaces its list entry. */
function storeWithAgent() {
  const store = createAppShellSidebarStore()
  const load = (turnStartedAt?: string) =>
    store.setSidebarState({
      sidebarProjects: ["/p"],
      projectIndexDataByPath: {
        "/p": {
          project: "/p",
          totalCount: 1,
          revision: turnStartedAt ?? "idle",
          agents: [
            {
              id: "s1",
              title: "Agent",
              ...(turnStartedAt ? { streaming: true, turnStartedAt } : {}),
            },
          ],
        },
      },
    })
  const status = (event: Omit<AgentStatusEvent, "type">) =>
    store.setSidebarAgentStatusByKey((current) =>
      mergeSidebarAgentStatusMap(current, {
        type: "agent_status",
        agentId: "s1",
        ...event,
      })
    )
  const time = () => store.state.derived.sidebarAgents[0]?.turnStartedAt
  return { load, status, time }
}

describe("the time of a turn", () => {
  it("starts again with a status event, before the list loads", () => {
    const { load, status, time } = storeWithAgent()
    load(at(1))
    status({ streaming: true, turnStartedAt: at(3) })
    expect(time()).toBe(at(3))
  })

  it("comes from the list when that is newer", () => {
    const { load, status, time } = storeWithAgent()
    status({ streaming: true, turnStartedAt: at(1) })
    load(at(3))
    expect(time()).toBe(at(3))
  })

  it("does not go on in the next turn", () => {
    const { load, status, time } = storeWithAgent()
    load()
    status({ streaming: true, turnStartedAt: at(1) })
    status({ streaming: false })
    status({ streaming: true })
    expect(time()).toBeUndefined()
  })
})
