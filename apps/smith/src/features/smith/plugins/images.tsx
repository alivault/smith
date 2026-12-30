/**
 * The web part of the Images plugin: a tab with all images of the agent and
 * its subagents. The view is in `images-view.tsx`, which loads with the tab.
 */
import { ImagesIcon } from "lucide-react"

import type { SmithWebPlugin } from "@/features/smith/plugins/contract"
import { preloadableLazy } from "@/lib/preloadable-lazy"

const view = preloadableLazy(
  async () => (await import("@/features/smith/plugins/images-view")).ImagesTab
)

export const imagesWebPlugin: SmithWebPlugin = {
  id: "images",
  contribute(contributions) {
    contributions.rightSidebarTab({
      id: "plugin:images",
      title: "Images",
      keywords: ["screenshots", "pictures"],
      icon: <ImagesIcon />,
      requiresAgent: true,
      preload: view.preload,
      Component: view.Component,
    })
  },
}
