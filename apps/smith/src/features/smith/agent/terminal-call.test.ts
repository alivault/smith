import { describe, expect, test } from "vite-plus/test"

import type { ConversationItem, ToolBlock } from "@/lib/smith"
import {
  formatTimeLeft,
  runningTerminalWaits,
  terminalCall,
  terminalJobLabel,
  terminalLabel,
  terminalSummary,
  terminalWaitDeadline,
  terminalWaitOutcome,
} from "@/features/smith/agent/terminal-call"

function tool(partial: Partial<ToolBlock>): ToolBlock {
  return {
    type: "tool",
    name: "terminal",
    callId: "call-1",
    output: "",
    isError: false,
    running: false,
    ...partial,
  }
}

const WAIT_ARGS = {
  action: "wait",
  id: "jmx6h4rvj8gj1",
  pattern: "builder serving|error|failed",
  timeout_ms: 300_000,
}

describe("terminalCall", () => {
  test("reads the arguments of an old call without details", () => {
    expect(terminalCall(tool({ args: WAIT_ARGS }))).toEqual({
      action: "wait",
      id: "jmx6h4rvj8gj1",
      pattern: "builder serving|error|failed",
      timeoutMs: 300_000,
    })
  })

  test("reads the name, agent, and start from the details", () => {
    const call = terminalCall(
      tool({
        args: JSON.stringify(WAIT_ARGS),
        details: {
          id: "jmx6h4rvj8gj1",
          name: "engine builder (:7481)",
          agentId: "s211227",
          timeoutMs: 300_000,
          waitStartedAt: 1000,
          result: "match",
        },
      })
    )
    expect(call).toMatchObject({
      name: "engine builder (:7481)",
      agentId: "s211227",
      waitStartedAt: 1000,
      result: "match",
    })
  })

  test("clamps the timeout as the server does, with a default", () => {
    expect(
      terminalCall(tool({ args: { action: "wait", id: "j", timeout_ms: 9e9 } }))
        .timeoutMs
    ).toBe(300_000)
    expect(
      terminalCall(tool({ args: { action: "wait", id: "j" } })).timeoutMs
    ).toBe(60_000)
  })
})

describe("terminalJobLabel", () => {
  test("prefers the name in the details", () => {
    expect(
      terminalJobLabel({ id: "j1", name: "dev server" }, () => "other")
    ).toBe("dev server")
  })

  test("looks the ID up, then falls back to the ID", () => {
    const lookup = (id: string) => (id === "j1" ? "dev server" : undefined)
    expect(terminalJobLabel({ id: "j1" }, lookup)).toBe("dev server")
    expect(terminalJobLabel({ id: "u-12345678" }, lookup)).toBe("u-12345678")
    expect(terminalJobLabel({}, lookup)).toBeUndefined()
  })
})

describe("terminalWaitOutcome", () => {
  test("names each result", () => {
    expect(terminalWaitOutcome("match")).toBe("matched")
    expect(terminalWaitOutcome("waiting")).toBe("input wanted")
    expect(terminalWaitOutcome("exit")).toBe("exited")
    expect(terminalWaitOutcome("ended")).toBe("exited")
    expect(terminalWaitOutcome("timeout")).toBe("timed out")
    expect(terminalWaitOutcome("aborted")).toBe("stopped")
  })

  test("reads the text of an old result", () => {
    expect(terminalWaitOutcome(undefined, "Matched new output: ready")).toBe(
      "matched"
    )
    expect(
      terminalWaitOutcome(undefined, "Timed out. The job still runs.")
    ).toBe("timed out")
    expect(terminalWaitOutcome(undefined, "something else")).toBeUndefined()
  })
})

test("formatTimeLeft", () => {
  expect(formatTimeLeft(88_000)).toBe("1m 28s left")
  expect(formatTimeLeft(87_100)).toBe("1m 28s left")
  expect(formatTimeLeft(45_000)).toBe("45s left")
  expect(formatTimeLeft(-5)).toBe("0s left")
})

test("terminalWaitDeadline uses the wait's start, then the call's", () => {
  expect(terminalWaitDeadline({ timeoutMs: 1000, waitStartedAt: 50 }, 10)).toBe(
    1050
  )
  expect(terminalWaitDeadline({ timeoutMs: 1000 }, 10)).toBe(1010)
  expect(terminalWaitDeadline({ timeoutMs: 1000 }, undefined)).toBeUndefined()
})

describe("terminalSummary and terminalLabel", () => {
  test("a running wait names the job and the pattern", () => {
    const block = tool({
      args: WAIT_ARGS,
      running: true,
      details: { id: "jmx6h4rvj8gj1", name: "engine builder (:7481)" },
    })
    expect(terminalLabel(block)).toBe("Waiting for")
    expect(terminalSummary(block)).toBe(
      "engine builder (:7481) until builder serving|error|failed"
    )
  })

  test("a finished wait adds its outcome", () => {
    const block = tool({
      args: WAIT_ARGS,
      details: { id: "jmx6h4rvj8gj1", result: "timeout" },
    })
    expect(terminalLabel(block)).toBe("Waited for")
    expect(terminalSummary(block, () => "engine builder (:7481)")).toBe(
      "engine builder (:7481) until builder serving|error|failed · timed out"
    )
  })

  test("other actions keep the tool name and show the job", () => {
    const block = tool({
      args: { action: "read", id: "j1" },
      details: { id: "j1", name: "dev server" },
    })
    expect(terminalLabel(block)).toBeUndefined()
    expect(terminalSummary(block)).toBe("read · dev server")
    expect(terminalSummary(tool({ args: { action: "read", id: "j2" } }))).toBe(
      "read · j2"
    )
    expect(
      terminalSummary(tool({ args: { action: "open", label: "Shell" } }))
    ).toBe("open · Shell")
    expect(terminalSummary(tool({ args: { action: "list" } }))).toBe("list")
  })
})

describe("runningTerminalWaits", () => {
  const assistant = (blocks: ToolBlock[]): ConversationItem => ({
    kind: "assistant",
    blocks,
  })
  const user = (queued = false): ConversationItem => ({
    kind: "user",
    text: "go",
    images: [],
    ...(queued ? { queued } : {}),
  })

  test("finds the running waits of the newest turn", () => {
    const waits = runningTerminalWaits([
      user(),
      assistant([tool({ callId: "old", args: WAIT_ARGS, running: true })]),
      user(),
      assistant([
        tool({ callId: "done", args: WAIT_ARGS }),
        tool({
          callId: "live",
          args: WAIT_ARGS,
          running: true,
          details: { name: "engine builder (:7481)", agentId: "s2" },
        }),
        tool({
          callId: "read",
          args: { action: "read", id: "j1" },
          running: true,
        }),
      ]),
      user(true),
    ])
    expect(waits).toEqual([
      {
        callId: "live",
        jobId: "jmx6h4rvj8gj1",
        name: "engine builder (:7481)",
        agentId: "s2",
        pattern: "builder serving|error|failed",
      },
    ])
  })

  test("is empty without a running wait", () => {
    expect(runningTerminalWaits([])).toEqual([])
    expect(
      runningTerminalWaits([user(), assistant([tool({ args: WAIT_ARGS })])])
    ).toEqual([])
  })
})
