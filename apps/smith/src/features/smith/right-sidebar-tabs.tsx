/**
 * What the desktop sidebar and the phone sidebar share about their tabs:
 * which tabs can show now, and what their state is.
 */
import type * as React from "react"
import { FolderTreeIcon, GlobeIcon, SquareTerminalIcon } from "lucide-react"

import "@/features/smith/agent/register"
import { useAgentExtensions } from "@/features/smith/agent/agent-extensions"
import { useAgentBrowserUse } from "@/features/smith/agent/browser-use"
import { useMachineFeatureCheck } from "@/features/smith/machine-store"
import type {
  RightSidebarDocumentKind,
  RightSidebarPluginTab,
} from "@/features/smith/plugins/contract"
import {
  rightSidebarDocumentKinds,
  rightSidebarPluginTabs,
} from "@/features/smith/plugins/registry"
import { useGitHubRepo } from "@/features/smith/right-sidebar-issues-data"
import { LinearMarkIcon } from "@/features/smith/linear-icons"
import type { AddableTab } from "@/features/smith/sidebar-document-tabs"
import type { TabIndicator } from "@/features/smith/pane-tab"
import type { SidebarTabItem } from "@/features/smith/tab-row"

/** The GitHub mark (Lucide has no brand icons). */
export function GitHubMarkIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  )
}

/** The icon and the name of each built-in tool tab. */
export const TOOL_TABS = {
  issues: { icon: <GitHubMarkIcon />, label: "GitHub" },
  linear: { icon: <LinearMarkIcon />, label: "Linear" },
  browser: { icon: <GlobeIcon />, label: "Browser" },
  terminal: { icon: <SquareTerminalIcon />, label: "Terminal" },
  files: { icon: <FolderTreeIcon />, label: "Files" },
} satisfies Partial<
  Record<SidebarTabItem, { icon: React.ReactNode; label: string }>
>

export type ToolTab = keyof typeof TOOL_TABS

/** The tools of the "+" menu, in order. */
export const ADDABLE_TOOL_TABS: ReadonlyArray<ToolTab> = [
  "issues",
  "linear",
  "browser",
  "terminal",
  "files",
]

/** What the "+" menu of a sidebar offers: the tabs that can show and are not open. */
export function addableSidebarTabs(
  support: SidebarTabSupport,
  isOpen: (item: SidebarTabItem) => boolean
): Array<AddableTab> {
  const [leading, plugins] = [true, false].map((first) =>
    support.plugins
      .filter((tab) => Boolean(tab.leading) === first && !isOpen(tab.id))
      .map((tab) => ({ item: tab.id, icon: tab.icon, label: tab.title }))
  ) as [Array<AddableTab>, Array<AddableTab>]
  const tools = ADDABLE_TOOL_TABS.filter(
    (tool) => support.tools[tool] && !isOpen(tool)
  ).map((tool) => ({ item: tool, ...TOOL_TABS[tool] }))
  return [...leading, ...tools, ...plugins]
}

export type SidebarTabSupport = {
  /** Whether a tool can open on this machine and in this folder. */
  tools: Record<ToolTab, boolean>
  /** The plugin tabs of this agent and machine. */
  plugins: Array<RightSidebarPluginTab>
  /** The document tabs that can show on this machine, by kind. */
  documentKinds: ReadonlyMap<string, RightSidebarDocumentKind>
  /** A dot on a plugin tab that has live work. */
  pluginIndicators: ReadonlyMap<string, TabIndicator>
  browser: ReturnType<typeof useAgentBrowserUse>
}

export function useSidebarTabSupport({
  active,
  agentId,
  cwd,
  viewerContextId,
}: {
  /** The sidebar shows. */
  active: boolean
  agentId: string | undefined
  cwd: string
  viewerContextId: string
}): SidebarTabSupport {
  const hasFeature = useMachineFeatureCheck()
  const issuesAvailable = hasFeature("github-issues")
  const githubRepo = useGitHubRepo({
    viewerContextId,
    cwd,
    enabled: active && issuesAvailable,
  })
  const browser = useAgentBrowserUse(viewerContextId, agentId)
  const pluginState = useAgentExtensions(
    viewerContextId,
    agentId,
    active && Boolean(agentId)
  ).data
  const plugins = rightSidebarPluginTabs().filter(
    (tab) =>
      (!tab.requiresAgent || Boolean(agentId)) &&
      (!tab.preview || Boolean(agentId) || Boolean(cwd)) &&
      hasFeature(tab.feature, tab.featureMarker)
  )
  return {
    tools: {
      files: true,
      issues: issuesAvailable && githubRepo.data?.available === true,
      linear: hasFeature("linear"),
      browser: hasFeature("browser"),
      terminal: hasFeature("native-pty"),
    },
    plugins,
    documentKinds: new Map(
      rightSidebarDocumentKinds()
        .filter((kind) => hasFeature(kind.feature, kind.featureMarker))
        .map((kind) => [kind.kind, kind])
    ),
    pluginIndicators: new Map(
      plugins.flatMap((tab) => {
        const indicator = tab.indicator?.(pluginState ?? {})
        return indicator ? [[tab.id, indicator] as const] : []
      })
    ),
    browser,
  }
}
