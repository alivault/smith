import { describe, expect, it } from "vite-plus/test"

import { cookieImportHint } from "@/features/smith/agent/browser-cookie-import"

const mac = { name: "MacBook-Pro", platform: "darwin" }

describe("cookieImportHint", () => {
  it("names the computer that has the browser", () => {
    const hint = cookieImportHint({
      browserName: "Google Chrome",
      firefox: false,
      computer: mac,
      sameDevice: true,
    })
    expect(hint.text).toContain("Smith reads Google Chrome on MacBook-Pro")
    expect(hint.text).toContain("macOS may ask")
    expect(hint.warning).toBeUndefined()
  })

  it("warns when the user is not at the Mac that shows the prompt", () => {
    const hint = cookieImportHint({
      browserName: "Google Chrome",
      firefox: false,
      computer: mac,
      sameDevice: false,
    })
    expect(hint.warning).toMatch(/on MacBook-Pro's own screen/)
    expect(hint.warning).toMatch(/choose Firefox/)
  })

  it("needs no password note for Firefox", () => {
    const hint = cookieImportHint({
      browserName: "Firefox",
      firefox: true,
      computer: mac,
      sameDevice: false,
    })
    expect(hint.warning).toBeUndefined()
    expect(hint.text).toBe(
      "Smith reads Firefox on MacBook-Pro. Nothing leaves MacBook-Pro."
    )
  })

  it("tells about the keyring on Linux", () => {
    const hint = cookieImportHint({
      browserName: "Google Chrome",
      firefox: false,
      computer: { name: "asahi", platform: "linux" },
      sameDevice: false,
    })
    expect(hint.text).toMatch(/login keyring of asahi/)
    expect(hint.text).toMatch(/on asahi's screen/)
  })
})
