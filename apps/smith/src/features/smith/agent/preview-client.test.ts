import { describe, expect, it } from "vite-plus/test"

import {
  acceptsFrameMessage,
  clientRunsOn,
  clientTabUrl,
  forwardsToClient,
  framesFromClient,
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
    expect(route("local", undefined, "auto", "localhost")).toBe("localhost")
  })

  it("forwards to this computer when it is another machine of the hub", () => {
    expect(route("m_oasis", AIR)).toBe("client")
    expect(route("local", AIR)).toBe("client")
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
    expect(route("m_oasis", undefined)).toBe("helper")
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

describe("framesFromClient", () => {
  const frames = (
    targetMachineId: string,
    client: PreviewClient | undefined,
    options: {
      loadFrom?: "auto" | "localhost" | "tailscale" | "forward" | "client"
      localhostBlocked?: boolean
      pageHostname?: string
    } = {}
  ) =>
    framesFromClient({
      targetMachineId,
      pageHostname: options.pageHostname ?? TAILNET,
      loadFrom: options.loadFrom ?? "auto",
      client,
      localhostBlocked: options.localhostBlocked,
    })

  it("loads localhost on this computer when it is another machine", () => {
    expect(frames("m_oasis", AIR)).toBe(true)
    expect(frames("m_oasis", HUB_DEVICE)).toBe(true)
  })

  it("keeps the direct localhost of the same device", () => {
    expect(frames("local", HUB_DEVICE)).toBe(false)
    expect(frames("m_air", AIR)).toBe(false)
  })

  it("uses the hub when there is no forward", () => {
    expect(frames("m_oasis", undefined)).toBe(false)
    expect(frames("m_oasis", STRANGER)).toBe(false)
    expect(frames("m_oasis", { ...AIR, localhostForward: false })).toBe(false)
    expect(frames("m_oasis", { ...AIR, canForward: false })).toBe(false)
  })

  it("uses the hub after localhost was blocked (or a forward failed)", () => {
    expect(frames("m_oasis", AIR, { localhostBlocked: true })).toBe(false)
  })

  it("is only for Automatic", () => {
    expect(frames("m_oasis", AIR, { loadFrom: "tailscale" })).toBe(false)
    expect(frames("m_oasis", AIR, { loadFrom: "forward" })).toBe(false)
    expect(frames("m_oasis", AIR, { loadFrom: "client" })).toBe(false)
  })
})

describe("acceptsFrameMessage", () => {
  const frame = { window: { name: "frame" }, origin: "http://localhost:3000" }

  it("takes messages of the frame from the preview's exact origin", () => {
    expect(
      acceptsFrameMessage(
        { origin: "http://localhost:3000", source: frame.window },
        frame
      )
    ).toBe(true)
    expect(
      acceptsFrameMessage(
        {
          origin: "https://macbook-pro.tail9da215.ts.net:8443",
          source: frame.window,
        },
        { ...frame, origin: "https://macbook-pro.tail9da215.ts.net:8443" }
      )
    ).toBe(true)
  })

  it("drops other origins, other windows, and no frame", () => {
    for (const origin of [
      "http://localhost:3001",
      "http://127.0.0.1:3000",
      "https://localhost:3000",
      "null",
      "https://evil.example",
    ])
      expect(acceptsFrameMessage({ origin, source: frame.window }, frame)).toBe(
        false
      )
    expect(
      acceptsFrameMessage(
        { origin: "http://localhost:3000", source: { name: "other" } },
        frame
      )
    ).toBe(false)
    expect(
      acceptsFrameMessage(
        { origin: "http://localhost:3000", source: null },
        { window: null, origin: "http://localhost:3000" }
      )
    ).toBe(false)
    expect(
      acceptsFrameMessage(
        { origin: "", source: frame.window },
        { ...frame, origin: "" }
      )
    ).toBe(false)
  })
})

describe("clientRunsOn", () => {
  it("is true only for the machine that shows the page", () => {
    expect(clientRunsOn(HUB_DEVICE, "local")).toBe(true)
    expect(clientRunsOn({ sameDevice: true }, "local")).toBe(true)
    expect(clientRunsOn(HUB_DEVICE, "m_air")).toBe(false)
    expect(clientRunsOn(AIR, "m_air")).toBe(true)
    expect(clientRunsOn(AIR, "local")).toBe(false)
    expect(clientRunsOn(STRANGER, "local")).toBe(false)
    expect(clientRunsOn(undefined, "local")).toBe(false)
  })
})
