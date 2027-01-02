import type { SmithPlugin } from "../../contract.ts"

export const webAccessPlugin: SmithPlugin = {
  manifest: {
    id: "web-access",
    title: "Web access",
    version: "1.0.0",
  },
  async contribute(contributions) {
    const { createWebAccessExtension } = await import("./extension.ts")
    contributions.extension(createWebAccessExtension())
  },
}
