import { describe, expect, it } from "vite-plus/test"

import {
  previewTunnelChip,
  projectName,
} from "@/features/smith/agent/preview-tunnel-chip"

describe("previewTunnelChip", () => {
  it("shows no chip without a tunnel", () => {
    expect(previewTunnelChip({ opened: null, targetLabel: "x" })).toBe(
      undefined
    )
    // The hub's listener, or localhost on this device.
    expect(
      previewTunnelChip({
        opened: { src: "http://localhost:3000/", port: 3000 },
        targetLabel: "MacBook-Pro",
      })
    ).toBe(undefined)
  })

  it("tells the path of a forward to this computer", () => {
    expect(
      previewTunnelChip({
        opened: { src: "http://localhost:3000/app", port: 3000, client: true },
        clientLabel: "macbook-air",
        targetLabel: "MacBook-Pro",
        cwd: "/Users/ali/code/tiny-next/",
      })
    ).toEqual({
      kind: "client",
      label: "localhost",
      title: "localhost:3000 on macbook-air → MacBook-Pro:3000 (tiny-next)",
      localPort: 3000,
    })
  })

  it("tells the path through smith forward, with its own local port", () => {
    expect(
      previewTunnelChip({
        opened: { src: "http://localhost:3001/", port: 3000, forward: true },
        targetLabel: "MacBook-Pro",
      })
    ).toEqual({
      kind: "helper",
      label: "localhost",
      title:
        "localhost:3001 on this computer → MacBook-Pro:3000 via smith forward",
      localPort: 3001,
    })
  })

  it("names the project by the last folder", () => {
    expect(projectName("/a/b/tiny-next")).toBe("tiny-next")
    expect(projectName("C:\\code\\app\\")).toBe("app")
  })
})
