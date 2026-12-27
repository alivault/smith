/**
 * Smith's own extensions, in install order. Their prompt sections render after
 * the `smith` prompt extension, so sections that change often come last and
 * keep the provider prompt cache warm.
 */
import type { Extension } from "@earendil-works/pi-durable"

import { createAskExtension } from "./ask.ts"
import { createBrowserExtension } from "./browser.ts"
import type { HostBridge } from "./host.ts"
import { createOpenFileExtension } from "./open-file.ts"
import { createSidebarExtension } from "./sidebar.ts"
import { createAgentsExtension } from "./agents.ts"
import type { OriginalImages } from "../services/original-images.ts"

export type SmithExtensionOptions = {
  host: HostBridge
  dataDir: string
  /** Where the browser keeps its full-size screenshots. */
  originals?: OriginalImages
}

export function createSmithExtensions(options: SmithExtensionOptions): {
  extensions: Extension[]
} {
  const { host } = options
  return {
    extensions: [
      createAskExtension(host),
      createAgentsExtension(host),
      createBrowserExtension(host, options.originals),
      createOpenFileExtension(host),
      createSidebarExtension(host),
    ],
  }
}
