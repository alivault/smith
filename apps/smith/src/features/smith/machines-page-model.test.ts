import { describe, expect, test } from "vite-plus/test"

import {
  durationText,
  forwardsOfMachine,
  machineNeedsAttention,
  machineReason,
  pageMachines,
  resourceValues,
  swapInOrder,
  type SystemResources,
} from "@/features/smith/machines-page-model"

const GB = 1024 ** 3

describe("order", () => {
  test("the hub is first, the others keep the order of the sidebar", () => {
    const ids = pageMachines([{ id: "m_b" }, { id: "local" }, { id: "m_a" }])
    expect(ids.map((machine) => machine.id)).toEqual(["local", "m_b", "m_a"])
  })

  test("two machines change places, and the rest stays", () => {
    expect(swapInOrder(["m_b", "local", "m_a", "m_c"], "m_b", "m_a")).toEqual([
      "m_a",
      "local",
      "m_b",
      "m_c",
    ])
  })
})

describe("attention", () => {
  const problem = { kind: "error" as const, message: "Connection refused" }
  const needs = (
    machine: Partial<Parameters<typeof machineNeedsAttention>[0]>
  ) =>
    machineNeedsAttention(
      {
        id: "m_box",
        enabled: true,
        state: "online",
        version: "3.0.0",
        ...machine,
      },
      "3.1.0"
    )

  test("only a machine that should be connected", () => {
    expect(needs({})).toBe(false)
    expect(needs({ state: "offline", problem })).toBe(true)
    expect(needs({ enabled: false, state: "disabled" })).toBe(false)
  })

  test("a new try keeps the mark; the first connection has none", () => {
    expect(needs({ state: "connecting", problem })).toBe(true)
    expect(needs({ state: "connecting" })).toBe(false)
  })

  test("a failed update, until the machine has the version of the hub", () => {
    const update = { state: "failed" as const, startedAt: 1 }
    expect(needs({ update })).toBe(true)
    expect(needs({ update, version: "3.1.0" })).toBe(false)
  })

  test("not the restart of an update that runs", () => {
    const update = { state: "updating" as const, startedAt: 1 }
    expect(needs({ state: "offline", problem, update })).toBe(false)
  })
})

describe("the reason of a machine that is down", () => {
  const reason = (message: string, detail?: string) =>
    machineReason({
      target: "ali@workbox:2222",
      problem: { kind: "error", message, ...(detail ? { detail } : {}) },
    })

  test("plain words, with the text of SSH behind them", () => {
    const refused = "ssh: connect to host workbox: Connection refused"
    expect(reason(refused, `debug\n${refused}`)).toEqual({
      text: "The computer is there, but it does not accept SSH.",
      raw: `debug\n${refused}`,
    })
    expect(reason("ssh: Could not resolve hostname workbox")?.text).toBe(
      "The network does not know the name workbox."
    )
    expect(reason("workbox does not answer")?.text).toMatch(/asleep/)
  })

  test("other messages stay as they are", () => {
    expect(reason("smith status has no port")).toEqual({
      text: "smith status has no port",
    })
    expect(
      machineReason({
        target: "workbox",
        problem: {
          kind: "auth",
          message:
            "SSH needs your input for workbox. Run: smith machine reconnect workbox",
          detail: "Permission denied (publickey).",
        },
      })
    ).toEqual({
      text: "SSH needs your input for workbox.",
      raw: "Permission denied (publickey).",
    })
    expect(machineReason({ target: "workbox" })).toBeUndefined()
  })
})

describe("numbers", () => {
  const full: SystemResources = {
    platform: "linux",
    arch: "x64",
    system: "Ubuntu 24.04",
    cpu: { load: 0.123, cores: 8 },
    memory: { total: 32 * GB, available: 14 * GB },
    disk: { total: 1000 * GB, free: 90 * GB },
    uptime: 3 * 86_400,
    smith: { memory: 1.44 * GB, jobs: 2 },
  }

  test("each with its words", () => {
    expect(resourceValues(full).map((value) => value.text)).toEqual([
      "12%",
      "18 of 32 GB",
      "90 GB free",
      "3 d",
      "1.4 GB, 2 jobs",
    ])
  })

  test("a warning only when it matters", () => {
    const low = (resources: SystemResources) =>
      resourceValues(resources)
        .filter((value) => value.low)
        .map((value) => value.id)
    expect(low(full)).toEqual(["disk"])
    expect(
      low({ ...full, disk: { total: 1000 * GB, free: 110 * GB } })
    ).toEqual([])
    expect(
      low({ ...full, disk: undefined, memory: { total: 100, available: 4 } })
    ).toEqual(["memory"])
  })

  test("no place for a number that the server did not send", () => {
    const { cpu: _cpu, disk: _disk, smith: _smith, ...rest } = full
    expect(resourceValues(rest).map((value) => value.id)).toEqual([
      "memory",
      "uptime",
    ])
  })

  test("durations", () => {
    expect(durationText(10_000)).toBe("less than 1 min")
    expect(durationText(59 * 60_000)).toBe("59 min")
    expect(durationText(47 * 3_600_000)).toBe("47 h")
    expect(durationText(48 * 3_600_000)).toBe("2 d")
  })
})

test("forwarded ports show at the machine of the dev server", () => {
  const reverse = (targetId: string, port: number) => ({
    clientId: "m_mac",
    clientLabel: "mac",
    targetId,
    targetLabel: targetId,
    port,
    connections: 0,
    openedAt: 0,
    lastUsedAt: 0,
  })
  const list = {
    reverse: [reverse("m_box", 3000), reverse("m_gone", 4000)],
    helper: [
      {
        machineId: "m_box",
        machineLabel: "box",
        port: 5000,
        open: 1,
        since: 0,
      },
    ],
  }
  const ids = ["local", "m_box", "m_mac"]
  const ports = (id: string) => {
    const mine = forwardsOfMachine(list, id, ids)
    return [...mine.reverse, ...mine.helper].map((row) => row.port)
  }
  expect(ports("m_box")).toEqual([3000, 5000])
  expect(ports("local")).toEqual([4000])
  expect(ports("m_mac")).toEqual([])
})
