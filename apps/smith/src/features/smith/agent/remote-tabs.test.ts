import { afterEach, describe, expect, it, vi } from "vite-plus/test"
import {
  forgetPairing,
  isPaired,
  listTabs,
  pairDevice,
  remoteExtensions,
  shareTab,
  trustedHub,
} from "./remote-tabs"

const target = { machineId: "m_test", agentId: "s42" }
const origin = "https://hub.example"
function fixture() {
  const storage = new Map<string, string>()
  vi.stubGlobal("localStorage", {
    getItem: storage.get.bind(storage),
    setItem: storage.set.bind(storage),
    removeItem: storage.delete.bind(storage),
  })
  vi.stubGlobal("window", { location: { origin } })
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async () => Response.json({ ok: true }))
  vi.stubGlobal("fetch", fetch)
  return { fetch, storage }
}

afterEach(() => vi.unstubAllGlobals())

describe("remote tab sharing", () => {
  it("refuses insecure hubs before generating or sending credentials", async () => {
    const { fetch, storage } = fixture()
    for (const host of ["localhost", "127.0.0.1", "[::1]"])
      expect(trustedHub(new URL(`http://${host}:9999`))).toBe(true)
    for (const host of [
      "192.168.1.10",
      "localhost.example",
      "127.0.0.1.example",
    ]) {
      vi.stubGlobal("window", { location: { origin: `http://${host}` } })
      await expect(pairDevice("a", "12345678")).rejects.toThrow("HTTPS")
    }
    expect(fetch).not.toHaveBeenCalled()
    expect(storage.size).toBe(0)
  })

  it("stores only successful device tokens and forgets one extension at a time", async () => {
    const { fetch, storage } = fixture()
    await expect(pairDevice("a", "short")).rejects.toThrow("eight digits")
    expect(fetch).not.toHaveBeenCalled()
    fetch.mockResolvedValueOnce(
      Response.json({ error: "Expired code" }, { status: 403 })
    )
    await expect(pairDevice("a", "01234567")).rejects.toThrow("Expired code")
    expect(storage.size).toBe(0)
    await pairDevice("a", "01234567")
    await pairDevice("b", "12345678")
    expect(new Set(storage.values()).size).toBe(2)
    for (const token of storage.values())
      expect(token).toMatch(/^[a-f0-9]{64}$/)
    forgetPairing("a")
    expect(isPaired("b")).toBe(true)
    await expect(listTabs("a", target)).rejects.toThrow("Pair")
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it("uses hub URLs only and shares just the selected handle and request timestamp", async () => {
    const { fetch } = fixture()
    fetch.mockResolvedValueOnce(Response.json({ ok: true, extensions: [] }))
    expect(await remoteExtensions()).toEqual([])
    await pairDevice("a", "01234567")
    fetch.mockResolvedValueOnce(
      Response.json({
        ok: true,
        request: { ...target, title: "Reviewer", reason: "Check", at: 12 },
        tabs: [
          {
            id: "handle",
            title: "Account?private",
            origin: "https://example.com/a?query#hash",
          },
          { id: "internal", title: "Settings", origin: "chrome://settings" },
        ],
      })
    )
    const list = await listTabs("a", target)
    expect(list.tabs).toEqual([
      { id: "handle", title: "Account", origin: "https://example.com" },
    ])
    expect(fetch).toHaveBeenCalledTimes(3)
    await shareTab("a", list.request, "handle")
    const bodies = fetch.mock.calls.map(([url, init], index) => {
      expect(url instanceof URL && url.href).toBe(
        `${origin}/api/browser/extensions${index ? "/remote" : ""}`
      )
      expect(init).toMatchObject({
        mode: "same-origin",
        redirect: "error",
        cache: "no-store",
      })
      return typeof init?.body === "string" ? JSON.parse(init.body) : undefined
    })
    const common = { extensionId: "a", token: bodies[1].token }
    expect(bodies).toEqual([
      undefined,
      { ...common, action: "pair", code: "01234567" },
      { ...common, action: "list", ...target },
      { ...common, action: "share", ...target, at: 12, tabId: "handle" },
    ])
  })

  it("rejects a different agent and redacts echoed secrets", async () => {
    const { fetch } = fixture()
    fetch.mockResolvedValueOnce(
      Response.json({ message: "Invalid 12345678" }, { status: 400 })
    )
    await expect(pairDevice("a", "12345678")).rejects.toThrow(
      "Remote tab sharing failed"
    )
    await pairDevice("a", "12345678")
    fetch.mockResolvedValueOnce(
      Response.json({
        ok: true,
        request: { ...target, agentId: "s43", at: 12 },
        tabs: [],
      })
    )
    await expect(listTabs("a", target)).rejects.toThrow("request changed")
  })
})
