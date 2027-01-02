import * as React from "react"
import { FolderTreeIcon, GlobeIcon, SquareTerminalIcon } from "lucide-react"

import "@/features/smith/agent/register"
import { useAgentExtensions } from "@/features/smith/agent/agent-extensions"
import { useAgentBrowserUse } from "@/features/smith/agent/browser-use"
import { useMachineFeatureCheck } from "@/features/smith/machine-store"
import type {
  RightSidebarDocumentKind,
  RightSidebarPluginTab,
} from "@/features/smith/plugins/contract"
import { externalPluginTabs } from "@/features/smith/plugins/external-tab"
import { useTabPlugins } from "@/features/smith/plugins/plugins-query"
import {
  rightSidebarDocumentKinds,
  rightSidebarPluginTabs,
} from "@/features/smith/plugins/registry"
import { useGitHubRepo } from "@/features/smith/right-sidebar-issues-data"
import { ShownProjectContext } from "@/features/smith/shown-project"
import { LinearMarkIcon } from "@/features/smith/linear-icons"
import type { AddableTab } from "@/features/smith/sidebar-document-tabs"
import type { RightSidebarPluginTabId } from "@/features/smith/right-sidebar-types"
import type { TabIndicator } from "@/features/smith/pane-tab"
import type { SidebarTabItem } from "@/features/smith/tab-row"

export function GitHubMarkIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.39-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  )
}

export const TOOL_TABS = {
  issues: {
    icon: <GitHubMarkIcon />,
    label: "GitHub",
    keywords: ["issues", "pull requests", "pr", "actions", "checks", "ci"],
  },
  linear: { icon: <LinearMarkIcon />, label: "Linear", keywords: ["issues"] },
  browser: {
    icon: <GlobeIcon />,
    label: "Browser",
    keywords: ["preview", "web", "page"],
  },
  terminal: {
    icon: <SquareTerminalIcon />,
    label: "Terminal",
    keywords: ["shell", "console"],
  },
  files: {
    icon: <FolderTreeIcon />,
    label: "Files",
    keywords: ["tree", "explorer", "project"],
  },
} satisfies Partial<Record<SidebarTabItem, Omit<AddableTab, "item">>>

export type ToolTab = keyof typeof TOOL_TABS

export const ADDABLE_TOOL_TABS: ReadonlyArray<ToolTab> = [
  "issues",
  "linear",
  "browser",
  "terminal",
  "files",
]

type NewTab = AddableTab & { item: ToolTab | RightSidebarPluginTabId }

export function addableSidebarTabs(
  support: AvailableSidebarTabs,
  isOpen: (item: SidebarTabItem) => boolean
): Array<NewTab> {
  const [leading, plugins] = [true, false].map((first) =>
    support.plugins
      .filter((tab) => Boolean(tab.leading) === first && !isOpen(tab.id))
      .map((tab) => ({
        item: tab.id,
        icon: tab.icon,
        label: tab.title,
        keywords: tab.keywords,
      }))
  ) as [Array<NewTab>, Array<NewTab>]
  const tools = ADDABLE_TOOL_TABS.filter(
    (tool) => support.tools[tool] && !isOpen(tool)
  ).map((tool) => ({ item: tool, ...TOOL_TABS[tool] }))
  return [...leading, ...tools, ...plugins]
}

type AvailableSidebarTabs = {
  tools: Record<ToolTab, boolean>
  plugins: Array<RightSidebarPluginTab>
}

export function isPluginTabOffered(
  { feature, featureMarker, forProject }: RightSidebarPluginTab,
  {
    hasFeature,
    hasProject,
  }: {
    hasFeature: ReturnType<typeof useMachineFeatureCheck>
    hasProject: boolean
  }
) {
  return forProject ? hasProject : hasFeature(feature, featureMarker)
}

export function availableSidebarTabs({
  agentId,
  cwd,
  externalTabs,
  hasFeature,
  hasGitHubRepo,
  hasProject,
}: {
  agentId: string | undefined
  cwd: string
  externalTabs: ReadonlyArray<RightSidebarPluginTab>
  hasFeature: ReturnType<typeof useMachineFeatureCheck>
  hasGitHubRepo: boolean
  hasProject: boolean
}): AvailableSidebarTabs {
  return {
    tools: {
      files: true,
      issues: hasFeature("github-issues") && hasGitHubRepo,
      linear: hasFeature("linear"),
      browser: hasFeature("browser"),
      terminal: hasFeature("native-pty"),
    },
    plugins: [...rightSidebarPluginTabs(), ...externalTabs].filter(
      (tab) =>
        (!tab.requiresAgent || Boolean(agentId)) &&
        (!tab.preview || Boolean(agentId) || Boolean(cwd)) &&
        isPluginTabOffered(tab, { hasFeature, hasProject })
    ),
  }
}

export type SidebarTabSupport = AvailableSidebarTabs & {
  documentKinds: ReadonlyMap<string, RightSidebarDocumentKind>
  pluginIndicators: ReadonlyMap<string, TabIndicator>
  browser: ReturnType<typeof useAgentBrowserUse>
}

export function useSidebarTabSupport({
  active,
  agentId,
  cwd,
  viewerContextId,
}: {
  active: boolean
  agentId: string | undefined
  cwd: string
  viewerContextId: string
}): SidebarTabSupport {
  const hasFeature = useMachineFeatureCheck()
  const hasProject = Boolean(React.use(ShownProjectContext).project)
  const githubRepo = useGitHubRepo({
    viewerContextId,
    cwd,
    enabled: active && hasFeature("github-issues"),
  })
  const browser = useAgentBrowserUse(viewerContextId, agentId)
  const pluginState = useAgentExtensions(
    viewerContextId,
    agentId,
    active && Boolean(agentId)
  ).data
  const externalTabs = externalPluginTabs(useTabPlugins(viewerContextId))
  const available = availableSidebarTabs({
    agentId,
    cwd,
    externalTabs,
    hasFeature,
    hasGitHubRepo: githubRepo.data?.available === true,
    hasProject,
  })
  return {
    ...available,
    documentKinds: new Map(
      rightSidebarDocumentKinds()
        .filter((kind) => hasFeature(kind.feature, kind.featureMarker))
        .map((kind) => [kind.kind, kind])
    ),
    pluginIndicators: new Map(
      available.plugins.flatMap((tab) => {
        const indicator = tab.indicator?.(pluginState ?? {})
        return indicator ? [[tab.id, indicator] as const] : []
      })
    ),
    browser,
  }
}
