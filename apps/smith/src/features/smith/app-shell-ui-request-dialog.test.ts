// @vitest-environment jsdom
import { act, createElement, createRef } from "react"
import { createRoot } from "react-dom/client"
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test"
import { MachineProvider } from "@/lib/smith/machine-context"
import { copyTextToClipboard } from "@/lib/clipboard"
import {
  AppShellUiRequestDialogController,
  type AppShellUiRequestDialogHandle,
} from "./app-shell-ui-request-dialog"

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }))
vi.mock("@/lib/clipboard", () => ({
  copyTextToClipboard: vi.fn(async () => {}),
}))
const request = {
  type: "extension_ui_request",
  method: "auth",
  id: "test",
  title: "Test provider",
  authUrl: "https://example.invalid/verify",
} as const
const ref = createRef<AppShellUiRequestDialogHandle>()
let root: ReturnType<typeof createRoot>

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  HTMLElement.prototype.scrollIntoView = vi.fn()
  root = createRoot(document.createElement("div"))
  await act(async () =>
    root.render(
      createElement(MachineProvider, {
        machineId: "local",
        children: createElement(AppShellUiRequestDialogController, {
          viewerContextId: "test",
          ref,
        }),
      })
    )
  )
})
afterEach(async () => {
  await act(async () => root.unmount())
  Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView")
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test("device login displays the code, copies only the code and opens the original verification link", async () => {
  const open = vi.spyOn(window, "open").mockReturnValue(null)
  const authDeviceCode = "ABCD-12345"
  await act(async () =>
    ref.current!.open({
      ...request,
      authManualAllowed: false,
      authDeviceCode,
      message: `Enter code ${authDeviceCode} to continue.`,
    })
  )
  const code = document.querySelector("code")!
  expect(code.textContent).toBe(authDeviceCode)
  expect(code.closest(".sr-only")).toBeNull()
  const click = async (value: string) =>
    act(async () =>
      document
        .querySelector<HTMLElement>(`[cmdk-item][data-value="${value}"]`)!
        .click()
    )
  await click("copy-code")
  expect(copyTextToClipboard).toHaveBeenCalledWith(authDeviceCode)
  await click("open-login-page")
  expect(open).toHaveBeenCalledWith(
    request.authUrl,
    "_blank",
    "noopener,noreferrer"
  )
  expect(ref.current!.isOpen()).toBe(true)
  await act(async () => ref.current!.close(request.id))
  expect(ref.current!.isOpen()).toBe(false)
})

test.each([true, false])(
  "provider instructions are visible outside the screen reader description (manual: %s)",
  async (authManualAllowed) => {
    const message = authManualAllowed
      ? "Complete sign-in in your browser."
      : "Enter code TEST-1234 to continue."
    await act(async () =>
      ref.current!.open({ ...request, message, authManualAllowed })
    )
    expect(document.querySelector("[cmdk-list]")?.textContent).toContain(
      message
    )
    const copy = document.querySelector<HTMLElement>(
      '[cmdk-item][data-value="copy-code"]'
    )
    if (authManualAllowed) expect(copy).toBeNull()
    else {
      expect(copy?.textContent).toContain("Copy code")
      await act(async () => copy!.click())
      expect(copyTextToClipboard).toHaveBeenLastCalledWith("TEST-1234")
    }
    expect(
      Boolean(document.querySelector('[data-value="paste-redirect-url"]'))
    ).toBe(authManualAllowed)
  }
)
