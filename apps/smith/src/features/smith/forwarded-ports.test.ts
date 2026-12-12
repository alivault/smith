import { describe, expect, it } from "vite-plus/test"

import {
  helperRowText,
  idleText,
  parseForwardsList,
  reverseRowText,
} from "@/features/smith/forwarded-ports"

const NOW = 10_000_000

describe("forwarded port rows", () => {
  it("writes a reverse forward as one line", () => {
    expect(
      reverseRowText(
        {
          clientId: "m_air",
          clientLabel: "macbook-air",
          targetId: "m_pro",
          targetLabel: "MacBook-Pro",
          port: 3000,
          project: "tiny-next",
          connections: 2,
          openedAt: NOW - 600_000,
          lastUsedAt: NOW - 4 * 60_000 - 5000,
        },
        NOW
      )
    ).toBe(
      "3000 · macbook-air ← MacBook-Pro · tiny-next · 2 connections · idle 4 min"
    )
    expect(
      reverseRowText(
        {
          clientId: "local",
          clientLabel: "hub",
          targetId: "m_pro",
          targetLabel: "MacBook-Pro",
          port: 5173,
          connections: 1,
          openedAt: NOW,
          lastUsedAt: NOW,
        },
        NOW
      )
    ).toBe("5173 · hub ← MacBook-Pro · 1 connection · used now")
  })

  it("writes a tunnel of smith forward as one line", () => {
    expect(
      helperRowText({
        machineId: "m_pro",
        machineLabel: "MacBook-Pro",
        port: 3000,
        project: "tiny-next",
        open: 1,
        since: NOW,
        remote: "100.64.0.2",
      })
    ).toBe(
      "3000 · smith forward at 100.64.0.2 ← MacBook-Pro · tiny-next · 1 open tunnel"
    )
    expect(
      helperRowText({
        machineId: "local",
        machineLabel: "hub",
        port: 8080,
        open: 3,
        since: NOW,
      })
    ).toBe("8080 · smith forward ← hub · 3 open tunnels")
  })

  it("writes idle times in minutes and hours", () => {
    expect(idleText(NOW - 59_000, NOW)).toBe("used now")
    expect(idleText(NOW - 60_000, NOW)).toBe("idle 1 min")
    expect(idleText(NOW - 125 * 60_000, NOW)).toBe("idle 2 h")
    expect(idleText(NOW + 5000, NOW)).toBe("used now")
  })

  it("parses the hub's list and drops bad rows", () => {
    expect(parseForwardsList(undefined)).toEqual({ reverse: [], helper: [] })
    expect(
      parseForwardsList({
        ok: true,
        reverse: [
          {
            clientId: "m_air",
            clientLabel: "macbook-air",
            targetId: "m_pro",
            targetLabel: "MacBook-Pro",
            port: 3000,
            connections: 1,
            openedAt: 1,
            lastUsedAt: 2,
          },
          { clientId: "m_air", port: 0 },
          "bad",
        ],
        helper: [
          { machineId: "m_pro", port: 4000, open: 2, since: 3 },
          { port: "4000" },
        ],
      })
    ).toEqual({
      reverse: [
        {
          clientId: "m_air",
          clientLabel: "macbook-air",
          targetId: "m_pro",
          targetLabel: "MacBook-Pro",
          port: 3000,
          connections: 1,
          openedAt: 1,
          lastUsedAt: 2,
        },
      ],
      helper: [
        {
          machineId: "m_pro",
          machineLabel: "m_pro",
          port: 4000,
          open: 2,
          since: 3,
        },
      ],
    })
  })
})
