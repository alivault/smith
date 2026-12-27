import type { SmithPlugin } from "../../contract.ts"

/**
 * pi-web-access ships TypeScript in node_modules, which the build bundles.
 * Load it only when the plugin is active, so the catalog stays importable by
 * the source test runner.
 */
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
