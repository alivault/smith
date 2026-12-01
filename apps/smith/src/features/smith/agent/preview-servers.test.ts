import { describe, expect, it } from "vite-plus/test"

import {
  addPreviewServer,
  AGENT_BROWSER_LABEL,
  parsePreviewServers,
  PREVIEW_SERVER_DROP_MS,
  shouldSwitchPreview,
  updatePreviewServers,
} from "./preview-servers"

const listens =
  (...ports: number[]) =>
  async (port: number) =>
    ports.includes(port)

describe("shouldSwitchPreview", () => {
  const incoming = { port: 5174, path: "/" }

  it("sets the address when the project has none", async () => {
    expect(
      await shouldSwitchPreview({
        stored: undefined,
        incoming,
        isListening: listens(),
      })
    ).toBe(true)
  })

  it("keeps the address for the same port", async () => {
    expect(
      await shouldSwitchPreview({
        stored: { port: 5174, path: "/app" },
        incoming,
        isListening: listens(),
      })
    ).toBe(false)
  })

  it("keeps the address while its port listens", async () => {
    expect(
      await shouldSwitchPreview({
        stored: { port: 5173, path: "/" },
        incoming,
        isListening: listens(5173, 5174),
      })
    ).toBe(false)
  })

  it("switches when the port of the address does not listen", async () => {
    expect(
      await shouldSwitchPreview({
        stored: { port: 5173, path: "/" },
        incoming,
        isListening: listens(5174),
      })
    ).toBe(true)
  })

  it("switches for an open request", async () => {
    expect(
      await shouldSwitchPreview({
        stored: { port: 5173, path: "/" },
        incoming,
        open: true,
        storedByUser: true,
        isListening: listens(5173, 5174),
      })
    ).toBe(true)
  })

  it("keeps an address of the user, also when it does not listen", async () => {
    expect(
      await shouldSwitchPreview({
        stored: { port: 3000, path: "/" },
        incoming,
        storedByUser: true,
        isListening: listens(5174),
      })
    ).toBe(false)
  })

  it("keeps the address when the check fails", async () => {
    expect(
      await shouldSwitchPreview({
        stored: { port: 5173, path: "/" },
        incoming,
        isListening: () => Promise.reject(new Error("offline")),
      })
    ).toBe(false)
  })
})

describe("addPreviewServer", () => {
  it("keeps one entry for each port, in port order", () => {
    let list = addPreviewServer([], { port: 5174, path: "/", label: "b" }, 1)
    list = addPreviewServer(list, { port: 5173, path: "/", label: "a" }, 2)
    list = addPreviewServer(list, { port: 5174, path: "/docs" }, 3)
    expect(list).toEqual([
      { port: 5173, path: "/", label: "a", seenAt: 2 },
      { port: 5174, path: "/docs", label: "b", seenAt: 3 },
    ])
  })

  it("keeps a job's name over the agent's browser", () => {
    let list = addPreviewServer([], { port: 5173, path: "/", label: "web" }, 1)
    list = addPreviewServer(
      list,
      { port: 5173, path: "/", label: AGENT_BROWSER_LABEL },
      2
    )
    expect(list[0]?.label).toBe("web")
    list = addPreviewServer(list, { port: 5173, path: "/", label: "api" }, 3)
    expect(list[0]?.label).toBe("api")
  })

  it("clears the down time when a port comes again", () => {
    const list = addPreviewServer(
      [{ port: 5173, path: "/", seenAt: 1, downSince: 2 }],
      { port: 5173, path: "/" },
      3
    )
    expect(list).toEqual([{ port: 5173, path: "/", seenAt: 3 }])
  })
})

describe("updatePreviewServers", () => {
  const list = [
    { port: 3000, path: "/", seenAt: 0 },
    { port: 5173, path: "/", seenAt: 0 },
  ]

  it("dims a port that stopped, and drops it later", () => {
    const dimmed = updatePreviewServers(list, [5173], 100)
    expect(dimmed).toEqual([
      { port: 3000, path: "/", seenAt: 0, downSince: 100 },
      { port: 5173, path: "/", seenAt: 0 },
    ])
    expect(updatePreviewServers(dimmed, [5173], 200)).toEqual(dimmed)
    expect(
      updatePreviewServers(dimmed, [5173], 100 + PREVIEW_SERVER_DROP_MS)
    ).toEqual([{ port: 5173, path: "/", seenAt: 0 }])
  })

  it("clears the down time when the port listens again", () => {
    const dimmed = updatePreviewServers(list, [5173], 100)
    expect(updatePreviewServers(dimmed, [3000, 5173], 200)).toEqual(list)
  })
})

describe("parsePreviewServers", () => {
  it("reads a stored list and dedupes it by port", () => {
    const text = JSON.stringify([
      { port: 5173, path: "/", label: "web", seenAt: 1 },
      { port: 5173, path: "/new", seenAt: 2, downSince: 5 },
      { port: 0, path: "/" },
      { port: "x" },
      null,
    ])
    expect(parsePreviewServers(text)).toEqual([
      { port: 5173, path: "/new", label: "web", seenAt: 2, downSince: 5 },
    ])
  })

  it("gives an empty list for bad data", () => {
    expect(parsePreviewServers("")).toEqual([])
    expect(parsePreviewServers("{")).toEqual([])
    expect(parsePreviewServers("{}")).toEqual([])
  })
})
