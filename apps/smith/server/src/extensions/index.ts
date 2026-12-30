/**
 * Smith's own extensions, in install order. Their prompt sections render after
 * the `smith` prompt extension, so sections that change often come last and
 * keep the provider prompt cache warm.
 */
import type { Extension } from "@earendil-works/pi-durable"

import { createAskExtension } from "./ask.ts"
import type { HostBridge } from "./host.ts"
import { createOpenFileExtension } from "./open-file.ts"
import { createSidebarExtension } from "./sidebar.ts"
import { createTabsExtension } from "./tabs.ts"
import { createThemeExtension } from "./theme.ts"
import { createAgentsExtension } from "./agents.ts"

export type SmithExtensionOptions = {
  host: HostBridge
  dataDir: string
}

export function createSmithExtensions(options: SmithExtensionOptions): {
  extensions: Extension[]
} {
  const { host } = options
  return {
    extensions: [
      createAskExtension(host),
      createAgentsExtension(host),
      createOpenFileExtension(host),
      createSidebarExtension(host),
      createTabsExtension(host),
      createThemeExtension(host),
    ],
  }
}
