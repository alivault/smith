import { describe, expect, it } from "vite-plus/test"

import {
  canChooseLoadFrom,
  canReach,
  devServerUrl,
  localhostUrl,
  parseLoadFrom,
  remoteLoadLabel,
  usesLocalhost,
} from "@/features/smith/agent/preview-origin"

const TAILNET = "macbook-pro.tail9da215.ts.net"

describe("canChooseLoadFrom", () => {
  it("offers the choice for the local machine on a host that is not loopback", () => {
    expect(canChooseLoadFrom("local", TAILNET)).toBe(true)
    expect(canChooseLoadFrom("local", "192.168.1.5")).toBe(true)
  })

  it("does not offer it on loopback or for a remote machine", () => {
    expect(canChooseLoadFrom("local", "localhost")).toBe(false)
    expect(canChooseLoadFrom("local", "127.0.0.1")).toBe(false)
    expect(canChooseLoadFrom("local", "[::1]")).toBe(false)
    expect(canChooseLoadFrom("oasis", TAILNET)).toBe(false)
  })
})

describe("parseLoadFrom", () => {
  it("keeps known choices and defaults to auto", () => {
    expect(parseLoadFrom("localhost")).toBe("localhost")
    expect(parseLoadFrom("tailscale")).toBe("tailscale")
    expect(parseLoadFrom("auto")).toBe("auto")
    expect(parseLoadFrom("")).toBe("auto")
    expect(parseLoadFrom(null)).toBe("auto")
    expect(parseLoadFrom("other")).toBe("auto")
  })
})

describe("usesLocalhost", () => {
  const base = {
    machineId: "local",
    pageHostname: TAILNET,
    loadFrom: "auto" as const,
    sameDevice: true,
  }

  it("uses localhost on the same device in auto", () => {
    expect(usesLocalhost(base)).toBe(true)
  })

  it("uses Tailscale on another device or before the answer", () => {
    expect(usesLocalhost({ ...base, sameDevice: false })).toBe(false)
    expect(usesLocalhost({ ...base, sameDevice: undefined })).toBe(false)
  })

  it("uses Tailscale in auto after localhost was blocked", () => {
    expect(usesLocalhost({ ...base, localhostBlocked: true })).toBe(false)
  })

  it("follows a manual choice", () => {
    expect(
      usesLocalhost({ ...base, loadFrom: "localhost", sameDevice: false })
    ).toBe(true)
    expect(
      usesLocalhost({
        ...base,
        loadFrom: "localhost",
        sameDevice: false,
        localhostBlocked: true,
      })
    ).toBe(true)
    expect(usesLocalhost({ ...base, loadFrom: "tailscale" })).toBe(false)
  })

  it("always uses localhost when Smith is open on loopback", () => {
    expect(
      usesLocalhost({
        ...base,
        pageHostname: "localhost",
        loadFrom: "tailscale",
        sameDevice: false,
      })
    ).toBe(true)
  })

  it("never uses localhost for a remote machine", () => {
    expect(usesLocalhost({ ...base, machineId: "oasis" })).toBe(false)
    expect(
      usesLocalhost({
        ...base,
        machineId: "oasis",
        pageHostname: "localhost",
        loadFrom: "localhost",
      })
    ).toBe(false)
  })
})

describe("URLs and labels", () => {
  it("builds localhost URLs", () => {
    expect(localhostUrl({ port: 5173, path: "/" })).toBe(
      "http://localhost:5173/"
    )
    expect(localhostUrl({ port: 3000, path: "/app?a=1" })).toBe(
      "http://localhost:3000/app?a=1"
    )
  })

  it("names the other way", () => {
    expect(remoteLoadLabel(TAILNET)).toBe("Tailscale")
    expect(remoteLoadLabel("192.168.1.5")).toBe("192.168.1.5")
  })
})

describe("canReach", () => {
  it("is true when the request gives any answer", async () => {
    const fetcher = (async () => new Response(null)) as typeof fetch
    expect(await canReach("http://localhost:1", 100, fetcher)).toBe(true)
  })

  it("is false when the browser blocks the request", async () => {
    const fetcher = (async () => {
      throw new TypeError("Failed to fetch")
    }) as typeof fetch
    expect(await canReach("http://localhost:1", 100, fetcher)).toBe(false)
  })
})

describe("devServerUrl", () => {
  it("opens the dev server, not the hub's preview listener", () => {
    expect(devServerUrl("http://localhost:63183/app?a=1#top", 3000)).toBe(
      "http://localhost:3000/app?a=1#top"
    )
    expect(devServerUrl("http://127.0.0.1:63183/", 5173)).toBe(
      "http://localhost:5173/"
    )
  })

  it("keeps a URL that is not on this device", () => {
    const tailnet = `https://${TAILNET}:63183/app`
    expect(devServerUrl(tailnet, 3000)).toBe(tailnet)
    expect(devServerUrl("not a url", 3000)).toBe("not a url")
  })
})
