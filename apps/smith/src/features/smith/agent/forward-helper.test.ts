import { describe, expect, it } from "vite-plus/test"

import {
  forwardCommand,
  forwardedPort,
  forwardedUrl,
  helperTabUrl,
  helperUrl,
  parseForwardStatus,
  wantsForwardHelper,
  type ForwardHelperState,
} from "@/features/smith/agent/forward-helper"
import {
  parseLoadFrom,
  usesLocalhost,
} from "@/features/smith/agent/preview-origin"

const HUB = "https://macbook-pro.tail9da215.ts.net"

const RUNNING: ForwardHelperState = {
  running: true,
  ports: [
    { port: 5173, machineId: "local" },
    { port: 3000, localPort: 3001, machineId: "m_oasis" },
  ],
}

describe("parseForwardStatus", () => {
  it("reads the helper's ports for this hub", () => {
    expect(
      parseForwardStatus(
        {
          ok: true,
          hub: HUB,
          ports: [
            { port: 5173, machineId: "local" },
            { port: 3000, localPort: 3001, machineId: "m_oasis" },
            { port: "x", machineId: "local" },
            { port: 80 },
          ],
        },
        HUB
      )
    ).toEqual(RUNNING)
  })

  it("ignores a helper of another hub and bad answers", () => {
    expect(
      parseForwardStatus(
        { ok: true, hub: "https://other.ts.net", ports: [] },
        HUB
      )
    ).toEqual({ running: false })
    expect(parseForwardStatus(undefined, HUB)).toEqual({ running: false })
    expect(parseForwardStatus({ ok: true, hub: HUB }, HUB)).toEqual({
      running: false,
    })
  })
})

describe("the URL through the helper", () => {
  it("opens localhost on the helper's port, with the path", () => {
    expect(forwardedPort(RUNNING, "local", 5173)).toBe(5173)
    expect(forwardedPort(RUNNING, "m_oasis", 3000)).toBe(3001)
    expect(forwardedUrl(RUNNING, "local", { port: 5173, path: "/a?b=1" })).toBe(
      "http://localhost:5173/a?b=1"
    )
    expect(forwardedUrl(RUNNING, "m_oasis", { port: 3000, path: "" })).toBe(
      "http://localhost:3001/"
    )
  })

  it("needs the same machine and port, and a running helper", () => {
    expect(forwardedUrl(RUNNING, "m_oasis", { port: 5173, path: "/" })).toBe(
      undefined
    )
    expect(forwardedUrl(RUNNING, "local", { port: 4000, path: "/" })).toBe(
      undefined
    )
    expect(
      forwardedUrl({ running: false }, "local", { port: 5173, path: "/" })
    ).toBe(undefined)
  })

  it("follows the Load from choice", () => {
    const address = { port: 5173, path: "/" }
    for (const loadFrom of ["auto", "forward"] as const)
      expect(
        helperUrl({ state: RUNNING, machineId: "local", address, loadFrom })
      ).toBe("http://localhost:5173/")
    for (const loadFrom of ["localhost", "tailscale"] as const)
      expect(
        helperUrl({ state: RUNNING, machineId: "local", address, loadFrom })
      ).toBe(undefined)
  })

  it("keeps the page of the Preview frame for a new tab", () => {
    expect(
      helperTabUrl({
        state: RUNNING,
        machineId: "m_oasis",
        port: 3000,
        src: `${HUB}:8443/settings?tab=2#top`,
        loadFrom: "auto",
      })
    ).toBe("http://localhost:3001/settings?tab=2#top")
    expect(
      helperTabUrl({
        state: RUNNING,
        machineId: "m_oasis",
        port: 3000,
        src: "not a url",
        loadFrom: "auto",
      })
    ).toBe(undefined)
  })
})

describe("the helper on the page", () => {
  it("is asked for only on a page that is not on loopback", () => {
    expect(wantsForwardHelper("macbook-pro.tail9da215.ts.net")).toBe(true)
    expect(wantsForwardHelper("localhost")).toBe(false)
    expect(wantsForwardHelper("127.0.0.1")).toBe(false)
  })

  it("gives the command with the hub", () => {
    expect(forwardCommand(HUB)).toBe(
      "npx @alivault/smith forward --hub https://macbook-pro.tail9da215.ts.net"
    )
  })

  it("is a Load from choice that does not use the hub's localhost", () => {
    expect(parseLoadFrom("forward")).toBe("forward")
    expect(
      usesLocalhost({
        machineId: "local",
        pageHostname: "macbook-pro.tail9da215.ts.net",
        loadFrom: "forward",
        sameDevice: true,
      })
    ).toBe(false)
  })
})
