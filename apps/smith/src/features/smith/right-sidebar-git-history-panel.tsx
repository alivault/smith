import * as React from "react"
import { ChevronDownIcon, ChevronRightIcon, Maximize2Icon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { TitleTooltip } from "@/components/ui/tooltip"
import { GitCommitsSection } from "@/features/smith/right-sidebar-git-commits"
import { PaneDivider } from "@/features/smith/right-sidebar-pane-divider"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  RIGHT_SIDEBAR_HISTORY_CLOSED_STORAGE_KEY,
  RIGHT_SIDEBAR_HISTORY_HEIGHT_STORAGE_KEY,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith/storage"
import { cn } from "@/lib/utils"

const MIN_HEIGHT = 160
/** The headers of the changes, and some of their list. */
const SPACE_ABOVE = 170

/** The line is at the top edge of the panel, as wide as the panel. */
const TOP_EDGE = {
  direction: "column",
  x: { part: 0, px: 0 },
  y: { part: 0, px: 0 },
  length: { part: 1, px: 0 },
} as const

function heightLimits(panel: HTMLElement | null) {
  const space = panel?.parentElement?.clientHeight ?? 0
  const min = Math.min(MIN_HEIGHT, space / 2)
  return { min, max: Math.max(min, space - SPACE_ABOVE), space }
}

function readHeight() {
  const height = Number(
    safeLocalStorageGetItem(RIGHT_SIDEBAR_HISTORY_HEIGHT_STORAGE_KEY)
  )
  return height > 0 ? height : undefined
}

/**
 * The history below the changes, while its own tab is not open. The user can
 * close it to its header, change its height, or open it as a tab.
 */
export function GitHistoryPanel({
  active,
  cwd,
  onOpenCommitDiff,
  onOpenTab,
  viewerContextId,
}: Pick<
  React.ComponentProps<typeof GitCommitsSection>,
  "active" | "cwd" | "onOpenCommitDiff" | "viewerContextId"
> & { onOpenTab: () => void }) {
  const isMobile = useIsMobile()
  const panelRef = React.useRef<HTMLDivElement>(null)
  const startRef = React.useRef(0)
  const [open, setOpen] = React.useState(
    () =>
      safeLocalStorageGetItem(RIGHT_SIDEBAR_HISTORY_CLOSED_STORAGE_KEY) !== "1"
  )
  // Pixels that the user chose, or half of the space.
  const [height, setHeight] = React.useState(readHeight)
  const [dragged, setDragged] = React.useState<number | null>(null)
  const [share, setShare] = React.useState(0.5)

  const chosen = dragged ?? height
  const toggle = () => {
    setOpen(!open)
    safeLocalStorageSetItem(
      RIGHT_SIDEBAR_HISTORY_CLOSED_STORAGE_KEY,
      open ? "1" : "0"
    )
  }
  const header = (search: React.ReactNode) => (
    <div
      className={cn(
        "flex shrink-0 items-center gap-2 bg-background p-2",
        isMobile ? "min-h-[49px]" : "min-h-[45px]",
        open ? "border-b border-border/70" : "pb-safe-2"
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        className={cn(
          "-my-2 flex shrink-0 items-center gap-1 self-stretch text-xs font-bold tracking-[0.04em] text-muted-foreground uppercase outline-none hover:text-foreground focus-visible:text-foreground focus-visible:underline",
          !(open && search) && "flex-1"
        )}
        onClick={toggle}
      >
        History
        {open ? (
          <ChevronDownIcon className="size-3.5" />
        ) : (
          <ChevronRightIcon className="size-3.5" />
        )}
      </button>
      {open ? search : null}
      <TitleTooltip title="Open History as a tab">
        <Button
          variant="ghost"
          size={isMobile ? "icon" : "icon-sm"}
          aria-label="Open History as a tab"
          onClick={onOpenTab}
        >
          <Maximize2Icon className="size-3.5" />
        </Button>
      </TitleTooltip>
    </div>
  )

  if (!open)
    return (
      <div className="shrink-0 border-t border-border/70">{header(null)}</div>
    )
  return (
    <div
      ref={panelRef}
      className="relative min-h-0 shrink-0"
      style={{
        height: `max(min(${MIN_HEIGHT}px, 50%), min(${
          chosen === undefined ? "50%" : `${chosen}px`
        }, 100% - ${SPACE_ABOVE}px))`,
      }}
    >
      <GitCommitsSection
        active={active}
        cwd={cwd}
        header={header}
        onOpenCommitDiff={onOpenCommitDiff}
        viewerContextId={viewerContextId}
      />
      <PaneDivider
        begin={() => {
          const start = panelRef.current?.offsetHeight ?? 0
          const { min, max } = heightLimits(panelRef.current)
          startRef.current = start
          return (delta) => start - Math.min(max, Math.max(min, start - delta))
        }}
        divider={TOP_EDGE}
        label="Resize History"
        onCommit={(delta) => {
          const next = Math.round(startRef.current - delta)
          const { space } = heightLimits(panelRef.current)
          setHeight(next)
          if (space > 0) setShare(1 - next / space)
          safeLocalStorageSetItem(
            RIGHT_SIDEBAR_HISTORY_HEIGHT_STORAGE_KEY,
            String(next)
          )
        }}
        onDoubleClick={() => {
          setHeight(undefined)
          setShare(0.5)
          safeLocalStorageSetItem(RIGHT_SIDEBAR_HISTORY_HEIGHT_STORAGE_KEY, "")
        }}
        onPreview={(delta) =>
          setDragged(delta === null ? null : startRef.current - delta)
        }
        share={share}
      />
    </div>
  )
}
