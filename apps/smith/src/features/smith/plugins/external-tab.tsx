import * as React from "react"
import { PuzzleIcon } from "lucide-react"

import { TitleTooltip } from "@/components/ui/tooltip"
import { useSmithEvent } from "@/features/smith/agent/events"
import { buildRequestUrl, fetchJson } from "@/features/smith/app-shell-utils"
import type {
  RightSidebarPluginProps,
  RightSidebarPluginTab,
} from "@/features/smith/plugins/contract"
import {
  externalPluginIdOf,
  externalTabId,
  type TabPlugin,
} from "@/features/smith/plugins/external-plugins"
import { usePageColors } from "@/features/smith/plugins/page-colors"
import { useTabPlugins } from "@/features/smith/plugins/plugins-query"
import { machineApiUrl } from "@/lib/smith/machine"
import { useMachineId } from "@/lib/smith/machine-context"
import { cn } from "@/lib/utils"

const SANDBOX =
  "allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"

function PluginIcon({ icon }: { icon?: string }) {
  const mask = React.useId()
  if (!icon) return <PuzzleIcon />
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <mask id={mask} style={{ maskType: "alpha" }}>
        <image href={icon} width="24" height="24" />
      </mask>
      <rect width="24" height="24" fill="currentColor" mask={`url(#${mask})`} />
    </svg>
  )
}

type PageContext = { agentId?: string; cwd: string }

type PageMessage =
  | { type: "run"; id: number; command: string; input: unknown }
  | { type: "error"; message: string }

function pageMessageOf(event: MessageEvent): PageMessage | undefined {
  const data = event.data as { smithPlugin?: unknown } | null
  return data && typeof data === "object" && data.smithPlugin === 1
    ? (data as unknown as PageMessage)
    : undefined
}

function PluginPage({
  context,
  onLoad,
  onNavigate,
  plugin,
  revision,
  shown,
  viewerContextId,
}: {
  context: PageContext
  onLoad: () => void
  onNavigate: () => void
  plugin: TabPlugin
  revision: number
  shown: boolean
  viewerContextId: string
}) {
  const machineId = useMachineId()
  const page = usePageColors()
  const frameRef = React.useRef<HTMLIFrameElement>(null)
  const loadedRef = React.useRef(false)
  const start = { context, ...page }
  const send = (message: Record<string, unknown>) =>
    frameRef.current?.contentWindow?.postMessage(
      { smithPlugin: 1, ...message },
      "*"
    )
  const post = (path: string, body: Record<string, unknown>) =>
    fetchJson<{ result?: unknown }>(
      buildRequestUrl(`/api/plugins/${plugin.id}/${path}`, {
        machineId,
        contextId: viewerContextId,
      }),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }
    )

  const receive = React.useEffectEvent((event: MessageEvent) => {
    if (event.source !== frameRef.current?.contentWindow) return
    const message = pageMessageOf(event)
    if (message?.type === "run") {
      const { id, command, input } = message
      post("page-run", { command, input, agentId: context.agentId }).then(
        ({ result = null }) => send({ type: "result", id, result }),
        (error: unknown) =>
          send({
            type: "result",
            id,
            error: error instanceof Error ? error.message : String(error),
          })
      )
    } else if (message?.type === "error") {
      void post("page-error", { revision, message: message.message }).catch(
        () => undefined
      )
    }
  })
  React.useEffect(() => {
    window.addEventListener("message", receive)
    if (loadedRef.current) send({ type: "change" })
    return () => window.removeEventListener("message", receive)
  }, [])

  useSmithEvent("smith:plugin-data", (detail) => {
    if (detail.machineId === machineId && detail.pluginId === plugin.id)
      send({ type: "change" })
  })

  const state = JSON.stringify(start)
  const sendContext = React.useEffectEvent(() =>
    send({ type: "context", ...start })
  )
  React.useEffect(() => sendContext(), [state])

  return (
    <iframe
      ref={frameRef}
      title={plugin.title}
      name={state}
      sandbox={SANDBOX}
      src={machineApiUrl(
        machineId,
        `/api/plugins/${plugin.id}/page/${encodeURIComponent(plugin.tab.page)}?v=${revision}`
      )}
      onLoad={() => {
        if (loadedRef.current) onNavigate()
        else onLoad()
        loadedRef.current = true
      }}
      className={cn(
        "absolute inset-0 size-full border-0",
        !shown && "invisible"
      )}
    />
  )
}

function ExternalPluginView({
  agentId,
  cwd,
  pluginId,
  viewerContextId,
}: Pick<RightSidebarPluginProps, "agentId" | "cwd" | "viewerContextId"> & {
  pluginId: string
}) {
  const plugin = useTabPlugins(viewerContextId).find(
    ({ id }) => id === pluginId
  )
  const [visits, setVisits] = React.useState(0)
  const [loadedKey, setLoadedKey] = React.useState<string>()
  if (!plugin) return null
  const keyOf = (revision: number) => `${revision}:${visits}`
  const currentKey = keyOf(plugin.tab.revision)
  const keys = [
    ...new Set(
      loadedKey?.endsWith(`:${visits}`) ? [loadedKey, currentKey] : [currentKey]
    ),
  ]
  return (
    <div className="flex h-full min-h-0 flex-col">
      {plugin.error ? (
        <TitleTooltip title={plugin.error} onlyWhenTruncated>
          <div className="shrink-0 truncate border-b px-3 py-1.5 text-xs text-danger">
            {plugin.error}
          </div>
        </TitleTooltip>
      ) : null}
      <div className="relative min-h-0 flex-1">
        {keys.map((key) => (
          <PluginPage
            key={key}
            context={{ agentId, cwd }}
            onLoad={() => setLoadedKey(key)}
            onNavigate={() => setVisits((count) => count + 1)}
            plugin={plugin}
            revision={Number(key.split(":")[0])}
            shown={key === loadedKey}
            viewerContextId={viewerContextId}
          />
        ))}
      </div>
    </div>
  )
}

const components = new Map<string, RightSidebarPluginTab["Component"]>()

export function externalTabComponent(tab: string) {
  const pluginId = externalPluginIdOf(tab)
  if (!pluginId) return undefined
  const known = components.get(pluginId)
  if (known) return known
  const Component = (props: RightSidebarPluginProps) => (
    <ExternalPluginView {...props} pluginId={pluginId} />
  )
  components.set(pluginId, Component)
  return Component
}

export function externalPluginTabs(
  plugins: ReadonlyArray<TabPlugin>
): Array<RightSidebarPluginTab> {
  return plugins.map(({ id, tab, title }) => ({
    id: externalTabId(id),
    title,
    keywords: ["plugin"],
    icon: <PluginIcon icon={tab.icon} />,
    onDemand: true,
    Component: externalTabComponent(externalTabId(id))!,
  }))
}
