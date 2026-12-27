import {
  ControlPlugins,
  type PluginsStatus,
} from "@earendil-works/pi-roam/v1/control"
import {
  homePath,
  PageConnection,
  useHeld,
  useLinkHref,
  useMe,
  useRegistry,
} from "@earendil-works/pi-roam/v1/web"
import { PluginsApp } from "@earendil-works/pi-roam/v1/web/chrome"
import {
  BlocksIcon,
  CloudOffIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
  RotateCwIcon,
  ShieldIcon,
  TriangleAlertIcon,
} from "../ui/icons.ts"
import { TitleTooltip } from "../ui/tooltip.tsx"
import { cn } from "../ui/utils.ts"

// What Roam's top bar says at its end, at the foot of the sidebar. A phone
// keeps it in the bar: its sidebar is a drawer, closed most of the time.

const links = {
  connecting: { word: "Connecting…", Icon: LoaderCircleIcon },
  waiting: { word: "Offline", Icon: CloudOffIcon },
} as const

/** The page's connection to Smith. Beside Settings, so nothing moves for it. */
export function ConnectionStatus({ compact }: { compact: boolean }) {
  const state = useRegistry(PageConnection)
  const shown = state && state !== "connected" ? links[state] : undefined
  // Stays there empty, so that its first change is announced too.
  return (
    <TitleTooltip
      title={shown?.word ?? ""}
      side="right"
      openWhen={() => compact && !!shown}
    >
      <output
        aria-live="polite"
        data-smith-connection={shown && state}
        className={cn(
          "flex shrink-0 items-center gap-1.5 text-xs font-normal text-muted-foreground",
          state === "waiting" && "text-destructive",
          // Empty, it takes no part of the gap either.
          shown
            ? compact
              ? "size-8 justify-center"
              : "px-1"
            : compact
              ? "-mb-1"
              : "-ms-2"
        )}
      >
        {shown && (
          <shown.Icon
            aria-hidden="true"
            className={cn(
              "size-3.5 shrink-0",
              state === "connecting" && "text-primary motion-safe:animate-spin"
            )}
          />
        )}
        {shown && (
          <span className={compact ? "sr-only" : undefined}>{shown.word}</span>
        )}
      </output>
    </TitleTooltip>
  )
}

type Status = Exclude<PluginsStatus, { kind: "none" }>
const several = (count: number, one: string, more: string) =>
  count === 1 ? `1 ${one}` : `${count} ${more}`
function wordsOf(status: Status) {
  switch (status.kind) {
    case "failed":
      return several(status.count, "plugin failed", "plugins failed")
    case "policy":
      return "Device policy has a problem"
    case "restart":
      return "Restart needed"
    case "changed":
      return several(status.count, "plugin changed", "plugins changed")
    case "updates":
      return several(status.count, "plugin update", "plugin updates")
  }
}
const icons = {
  failed: TriangleAlertIcon,
  policy: ShieldIcon,
  restart: RotateCwIcon,
  changed: RefreshCwIcon,
  updates: BlocksIcon,
}

/** What the plugins need from an owner: a row that opens the Plugins page. */
export function PluginStatus({ compact }: { compact: boolean }) {
  const me = useMe()
  const href = useLinkHref()
  // Nobody else may ask for it.
  const owner = me?.kind === "person" && me.owner
  const hold = useHeld(ControlPlugins, owner ? {} : undefined, ["status"])
  const status = hold.kind === "ready" ? hold.held.data.status : undefined
  if (!status || status.kind === "none") return null
  const words = wordsOf(status)
  const Icon = icons[status.kind]
  const bad = status.kind === "failed" || status.kind === "policy"
  return (
    <TitleTooltip title={words} side="right" openWhen={() => compact}>
      <a
        aria-label={words}
        data-smith-plugin-status={status.kind}
        href={href(homePath([], PluginsApp))}
        className={cn(
          "flex h-8 items-center gap-2 rounded-lg text-sm font-normal text-muted-foreground no-underline hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring pointer-coarse:h-10",
          compact ? "w-8 justify-center" : "px-2"
        )}
      >
        <Icon
          aria-hidden="true"
          className={cn(
            "size-4 shrink-0",
            bad ? "text-destructive" : "text-warning"
          )}
        />
        {!compact && (
          <span role="status" className="truncate">
            {words}
          </span>
        )}
      </a>
    </TitleTooltip>
  )
}
