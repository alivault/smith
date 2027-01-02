// @vitest-environment jsdom
import type { MouseEvent } from "react"
import { afterEach, expect, test, vi } from "vite-plus/test"
import {
  conversationDevAddress,
  openConversationDevLink,
} from "./conversation-dev-link"

const preview = vi.hoisted(() => ({
  devServerTabUrl: vi.fn(),
  navigateTab: vi.fn(),
  showPreview: vi.fn(),
}))
vi.mock("./agent/browser-preview", () => preview)
vi.mock("@/lib/smith/toast", () => ({ toast: { error: vi.fn() } }))
afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

test("only HTTP dev links to loopback ports qualify", () => {
  for (const host of ["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]) {
    expect(
      conversationDevAddress(`http://${host}:3000/a%20b?q=1#section`)
    ).toEqual({ port: 3000, path: "/a%20b?q=1#section" })
  }
  for (const href of [
    "http://localhost:3141",
    "http://localhost:3149",
    "http://localhost:22",
    "http://localhost",
    "http://localhost:99999",
    "https://localhost:3000",
    "http://localhost.example:3000",
    "http://user@localhost:3000",
    "/relative",
    "#section",
  ])
    expect(conversationDevAddress(href)).toBeUndefined()
})

function click(button: number) {
  const currentTarget = document.createElement("div")
  currentTarget.innerHTML =
    '<a href="http://localhost:3000/test?x=1#top"><strong>Dev server</strong></a>'
  return Object.assign(
    {
      button,
      currentTarget,
      target: currentTarget.querySelector("strong"),
      isTrusted: true,
    } as unknown as MouseEvent,
    { preventDefault: vi.fn() }
  )
}

const context = { agentId: "s1", cwd: "/project" }

test.each(["local", "m_remote"])(
  "plain clicks reuse Preview on %s and update the path",
  async (machineId) => {
    const open = vi.spyOn(window, "open")
    const event = click(0)
    await openConversationDevLink(event, machineId, context)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(preview.showPreview).toHaveBeenCalledWith({
      ...context,
      machineId,
      port: 3000,
      path: "/test?x=1#top",
      open: true,
    })
    event.currentTarget.querySelector("a")!.href = "http://localhost:3000/next"
    await openConversationDevLink(event, machineId, context)
    expect(preview.showPreview).toHaveBeenLastCalledWith({
      ...context,
      machineId,
      port: 3000,
      path: "/next",
      open: true,
    })
    expect(open).not.toHaveBeenCalled()
    expect(preview.devServerTabUrl).not.toHaveBeenCalled()
  }
)

test.each([
  { button: 1 },
  { metaKey: true },
  { ctrlKey: true },
  { shiftKey: true },
  { fallback: true },
])("opens externally with forwarding for %o", async (options) => {
  const tab = { close: vi.fn() } as unknown as Window
  const open = vi.spyOn(window, "open").mockReturnValue(tab)
  const event = click(0)
  Object.assign(event, options)
  const url = "https://hub.example:8443/test?x=1#top"
  preview.devServerTabUrl.mockResolvedValueOnce(url)
  const pending = openConversationDevLink(
    event,
    "m_remote",
    "fallback" in options ? undefined : context
  )
  expect(preview.showPreview).not.toHaveBeenCalled()
  expect(open).toHaveBeenCalledWith("", "_blank")
  expect(event.preventDefault).toHaveBeenCalledOnce()
  await pending
  expect(preview.devServerTabUrl).toHaveBeenCalledWith("m_remote", {
    port: 3000,
    path: "/test?x=1#top",
  })
  expect(preview.navigateTab).toHaveBeenCalledWith(tab, url)
})

test("leaves modified local links, external sites, other handlers and downloads alone", async () => {
  const open = vi.spyOn(window, "open")
  await openConversationDevLink(
    { ...click(0), metaKey: true },
    "local",
    context
  )
  await openConversationDevLink(click(2), "m_remote", context)
  const external = click(0)
  external.currentTarget.querySelector("a")!.href = "https://example.com"
  await openConversationDevLink(external, "m_remote", context)
  expect(external.preventDefault).not.toHaveBeenCalled()
  const event = click(0)
  await openConversationDevLink(
    { ...event, defaultPrevented: true },
    "m_remote",
    context
  )
  await openConversationDevLink(
    { ...event, isTrusted: false },
    "m_remote",
    context
  )
  event.currentTarget.querySelector("a")!.download = "file"
  await openConversationDevLink(event, "m_remote", context)
  expect(preview.showPreview).not.toHaveBeenCalled()
  expect(open).not.toHaveBeenCalled()
  expect(preview.devServerTabUrl).not.toHaveBeenCalled()
})
