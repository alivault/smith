import { GaugeIcon } from "lucide-react"

import type { SmithWebPlugin } from "@/features/smith/plugins/contract"
import { preloadableLazy } from "@/lib/preloadable-lazy"

const view = preloadableLazy(
  async () => (await import("@/features/smith/plugins/context-view")).ContextTab
)

export const contextWebPlugin: SmithWebPlugin = {
  id: "context",
  contribute(contributions) {
    contributions.rightSidebarTab({
      id: "plugin:context",
      title: "Context",
      keywords: [
        "tokens",
        "compaction",
        "usage",
        "instructions",
        "system prompt",
        "AGENTS.md",
        "skills",
      ],
      icon: <GaugeIcon />,
      feature: "agent-context",
      preview: true,
      onDemand: true,
      preload: view.preload,
      Component: view.Component,
    })
  },
}
