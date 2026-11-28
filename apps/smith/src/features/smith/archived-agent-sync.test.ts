import { describe, expect, test } from "vite-plus/test"

import { updateStateFromSync } from "@/features/smith/app-shell-utils"
import { createInitialAgentState } from "@/lib/smith/sync"

describe("archived agent state", () => {
  const base = createInitialAgentState()

  test("a full sync sets and clears archived", () => {
    const archived = updateStateFromSync(base, {
      type: "state_sync",
      agentKey: "smith:a",
      agentId: "a",
      archived: true,
      items: [],
    })
    expect(archived.archived).toBe(true)

    const restored = updateStateFromSync(archived, {
      type: "state_sync",
      agentKey: "smith:a",
      items: [],
    })
    expect(restored.archived).toBeUndefined()
  })

  test("a partial sync keeps archived", () => {
    const archived = updateStateFromSync(base, {
      type: "state_sync",
      agentKey: "smith:a",
      archived: true,
      items: [],
    })
    const next = updateStateFromSync(archived, {
      type: "state_sync",
      hideThinkingBlock: true,
    })
    expect(next.archived).toBe(true)
  })
})
