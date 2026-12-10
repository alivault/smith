import { describe, expect, it } from "vite-plus/test"

import {
  compactUrl,
  fitAddress,
  tierBelow,
  toolbarTier,
} from "@/features/smith/agent/browser-toolbar"

describe("toolbarTier", () => {
  it("gives the tier of a width", () => {
    expect(toolbarTier(280)).toBe("tiny")
    expect(toolbarTier(319.5)).toBe("tiny")
    expect(toolbarTier(320)).toBe("narrow")
    expect(toolbarTier(360)).toBe("narrow")
    expect(toolbarTier(440)).toBe("medium")
    expect(toolbarTier(460)).toBe("medium")
    expect(toolbarTier(560)).toBe("wide")
    expect(toolbarTier(640)).toBe("wide")
  })

  it("is wide before the toolbar is measured", () => {
    expect(toolbarTier(0)).toBe("wide")
  })
})

describe("tierBelow", () => {
  it("compares tiers", () => {
    expect(tierBelow("narrow", "medium")).toBe(true)
    expect(tierBelow("medium", "medium")).toBe(false)
    expect(tierBelow("wide", "tiny")).toBe(false)
  })
})

describe("compactUrl", () => {
  it("drops the scheme and the root slash", () => {
    expect(compactUrl("https://example.com/")).toBe("example.com")
    expect(compactUrl("http://localhost:3000/")).toBe("localhost:3000")
  })

  it("keeps the path, the query and the hash", () => {
    expect(compactUrl("https://example.com/a/b?q=1#top")).toBe(
      "example.com/a/b?q=1#top"
    )
    expect(compactUrl("https://example.com/?q=1")).toBe("example.com/?q=1")
  })

  it("keeps other text", () => {
    expect(compactUrl("about:blank")).toBe("about:blank")
    expect(compactUrl("localhost:5173/app")).toBe("localhost:5173/app")
    expect(compactUrl("")).toBe("")
  })
})

describe("fitAddress", () => {
  const within = (length: number) => (value: string) => value.length <= length
  const address = "localhost:5173/settings/profile/notifications"

  it("keeps an address that fits", () => {
    expect(fitAddress(address, within(100))).toBe(address)
  })

  it("keeps the host and the end of the path", () => {
    expect(fitAddress(address, within(40))).toBe(
      "localhost:5173/…/profile/notifications"
    )
    expect(fitAddress(address, within(30))).toBe(
      "localhost:5173/…/notifications"
    )
    expect(fitAddress(address, within(24))).toBe("localhost:5173/…")
  })

  it("gives the host when only the host fits", () => {
    expect(fitAddress(address, within(16))).toBe("localhost:5173/…")
    expect(fitAddress(address, within(10))).toBe("localhost:5173")
  })

  it("does not cut inside a part of the path", () => {
    expect(fitAddress("example.com/install?ref=nav", within(20))).toBe(
      "example.com/…"
    )
    expect(fitAddress("example.com/a/b/", within(15))).toBe("example.com/…")
  })

  it("keeps an address without a path", () => {
    expect(fitAddress("example.com", within(4))).toBe("example.com")
  })
})
