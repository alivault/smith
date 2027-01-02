import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test"

const push = vi.hoisted(() => ({
  currentPushEndpoint: vi.fn<() => Promise<string | undefined>>(),
  presenceStatus: vi.fn<() => Promise<unknown>>(),
}))
const device = vi.hoisted(() => ({ isTouchOnlyDevice: vi.fn<() => boolean>() }))

vi.mock("@/features/smith/agent/push", () => push)
vi.mock("@/features/smith/keyboard-shortcuts", () => device)
vi.mock("@/features/smith/machine-store", () => ({
  viewerContextIdForSummaries: () => "ctx",
}))

import { hubPushesHere } from "@/features/smith/desktop-notice"

beforeEach(() => {
  push.currentPushEndpoint.mockResolvedValue("https://push.example/1")
  push.presenceStatus.mockResolvedValue({
    pushes: { done: true, question: false },
  })
  device.isTouchOnlyDevice.mockReturnValue(false)
})
afterEach(() => vi.clearAllMocks())

test("a browser without push tells the user itself", async () => {
  push.currentPushEndpoint.mockResolvedValue(undefined)
  device.isTouchOnlyDevice.mockReturnValue(true)
  expect(await hubPushesHere("done")).toBe(false)
})

test("a phone with push leaves it to the hub, also while the hub is silent", async () => {
  device.isTouchOnlyDevice.mockReturnValue(true)
  expect(await hubPushesHere("done")).toBe(true)
  expect(await hubPushesHere("question")).toBe(true)
  expect(push.presenceStatus).not.toHaveBeenCalled()
})

test("a computer leaves to the hub only what the hub sends now", async () => {
  expect(await hubPushesHere("done")).toBe(true)
  expect(await hubPushesHere("question")).toBe(false)
})

test("a computer tells the user itself when the hub does not answer", async () => {
  push.presenceStatus.mockRejectedValue(new Error("offline"))
  expect(await hubPushesHere("done")).toBe(false)
  push.presenceStatus.mockResolvedValue({ active: 0 })
  expect(await hubPushesHere("done")).toBe(false)
})
