import { LayoutGridIcon } from "lucide-react"

import type { SmithWebPlugin } from "@/features/smith/plugins/contract"
import { PROJECT_TAB } from "@/features/smith/plugins/project-tab"
import { preloadableLazy } from "@/lib/preloadable-lazy"

const panel = preloadableLazy(
  async () => (await import("@/features/smith/project-panel")).ProjectPanel
)

export const projectWebPlugin: SmithWebPlugin = {
  id: "project",
  contribute(contributions) {
    contributions.rightSidebarTab({
      id: PROJECT_TAB,
      title: "Project",
      keywords: ["agents", "main agent", "subagents"],
      icon: <LayoutGridIcon />,
      leading: true,
      fixedOnPhone: true,
      forProject: true,
      preload: panel.preload,
      Component: panel.Component,
    })
  },
}
