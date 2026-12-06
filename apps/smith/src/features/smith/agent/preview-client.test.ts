import { describe, expect, it } from "vite-plus/test"

import {
  clientTabUrl,
  forwardsToClient,
  parsePreviewClient,
  tabRoute,
  type PreviewClient,
} from "@/features/smith/agent/preview-client"

const TAILNET = "macbook-pro.tail9da215.ts.net"

const HUB_DEVICE: PreviewClient = {
  sameDevice: true,
  machineId: "local",
  machineLabel: "macbook-pro",
  localhostForward: true,
  canForward: true,
}
const AIR: PreviewClient = {
  sameDevice: false,
  machineId: "m_air",
  machineLabel: "macbook-air",
  localhostForward: true,
  canForward: true,
}
const STRANGER: PreviewClient = {
  sameDevice: false,
  candidate: { host: "ipad", user: "ali" },
}

function route(
  targetMachineId: string,
  client: PreviewClient | undefined,
  loadFrom: "auto" | "localhost" | "tailscale" | "forward" | "client" = "auto",
  pageHostname = TAILNET
) {
  return tabRoute({ targetMachineId, pageHostname, loadFrom, client })
}

describe("tabRoute", () => {
  it("opens localhost when the browser runs on the dev server's machine", () => {
    expect(route("local", HUB_DEVICE)).toBe("localhost")
    expect(route("m_air", AIR)).toBe("localhost")
    // A loopback page is on the hub's machine.
    expect(route("local", undefined, "auto", "localhost")).toBe("localhost")
  })

  it("forwards to this computer when it is another machine of the hub", () => {
    expect(route("m_oasis", AIR)).toBe("client")
    expect(route("local", AIR)).toBe("client")
    // The hub's own machine as the client, for a remote dev server.
    expect(route("m_oasis", HUB_DEVICE)).toBe("client")
    expect(route("m_oasis", HUB_DEVICE, "auto", "localhost")).toBe("client")
    expect(route("m_oasis", AIR, "client")).toBe("client")
  })

  it("does not ask smith forward when the computer is a machine", () => {
    const off = { ...AIR, localhostForward: false }
    expect(route("m_oasis", off)).toBe("hub")
    const old = { ...AIR, canForward: false }
    expect(route("m_oasis", old)).toBe("hub")
  })

  it("asks smith forward when the computer is not a machine", () => {
    expect(route("m_oasis", STRANGER)).toBe("helper")
    expect(route("local", { sameDevice: false })).toBe("helper")
    // The answer did not come yet.
    expect(route("m_oasis", undefined)).toBe("helper")
    // A loopback page needs no helper.
    expect(route("m_oasis", undefined, "auto", "localhost")).toBe("hub")
  })

  it("keeps the user's Load from choice first", () => {
    expect(route("m_oasis", AIR, "tailscale")).toBe("hub")
    expect(route("local", HUB_DEVICE, "tailscale")).toBe("hub")
    expect(route("m_oasis", AIR, "forward")).toBe("helper")
    expect(route("local", { sameDevice: false }, "localhost")).toBe("localhost")
  })
})

describe("forwardsToClient", () => {
  it("needs a client machine that is not the target, with the setting on", () => {
    expect(forwardsToClient(AIR, "m_oasis")).toBe(true)
    expect(forwardsToClient(AIR, "m_air")).toBe(false)
    expect(forwardsToClient(STRANGER, "m_oasis")).toBe(false)
    expect(forwardsToClient(undefined, "m_oasis")).toBe(false)
    expect(
      forwardsToClient({ ...AIR, localhostForward: false }, "m_oasis")
    ).toBe(false)
  })
})

describe("parsePreviewClient", () => {
  it("reads the hub's answer and drops bad fields", () => {
    expect(
      parsePreviewClient({
        ok: true,
        sameDevice: false,
        machineId: "m_air",
        machineLabel: "macbook-air",
        localhostForward: true,
        canForward: true,
      })
    ).toEqual(AIR)
    expect(
      parsePreviewClient({
        sameDevice: "yes",
        machineId: 3,
        candidate: { host: "ipad", user: "ali" },
      })
    ).toEqual(STRANGER)
    expect(parsePreviewClient(null)).toEqual({ sameDevice: false })
  })
})

describe("clientTabUrl", () => {
  it("keeps the path of the page on the dev server's port", () => {
    expect(
      clientTabUrl(5173, "https://hub.ts.net:8443/app/settings?tab=1#top")
    ).toBe("http://localhost:5173/app/settings?tab=1#top")
    expect(clientTabUrl(3000, undefined)).toBe("http://localhost:3000/")
  })
})
