import * as React from "react"

import { resizeRailPrimaryInteractiveClass } from "@/components/ui/resize-rail"
import type {
  LayoutDivider,
  Length,
} from "@/features/smith/right-sidebar-layout"
import {
  getSidebarHorizontalResizeCursor,
  getSidebarVerticalResizeCursor,
  installGlobalResizeCursor,
} from "@/hooks/use-sidebar-resize"
import { cn } from "@/lib/utils"

function css({ part, px }: Length) {
  return `calc(${part * 100}% + ${px}px)`
}

/** The line between two panes. It resizes them, as the sidebar's edge does. */
export function PaneDivider({
  begin,
  divider,
  hidden = false,
  id,
  label = "Resize panes",
  onCommit,
  onDoubleClick,
  onPreview,
  share,
}: {
  /** Start a move: gives how far the line can move for a wanted distance. */
  begin: () => (delta: number) => number
  divider: Pick<LayoutDivider, "direction" | "x" | "y" | "length">
  /** One pane shows alone. */
  hidden?: boolean
  /** Its name for the motion of the panes (pane-motion.ts). */
  id?: string
  label?: string
  /** Move the line by pixels. */
  onCommit: (delta: number) => void
  onDoubleClick?: () => void
  /** Show the line moved while the pointer drags; null ends the drag. */
  onPreview: (delta: number | null) => void
  /** The part of the first pane, for screen readers. */
  share: number
}) {
  const row = divider.direction === "row"
  const stopDrag = React.useRef<(() => void) | null>(null)
  // A divider that goes away in a drag ends the drag of the document.
  React.useEffect(() => () => stopDrag.current?.(), [])

  return (
    <div
      role="separator"
      data-pane-divider={id}
      aria-label={label}
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
      tabIndex={0}
      style={{
        left: css(divider.x),
        top: css(divider.y),
        [row ? "height" : "width"]: css(divider.length),
      }}
      className={cn(
        "pointer-events-auto absolute z-20 touch-none bg-transparent outline-hidden after:absolute after:bg-border/70 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-1",
        resizeRailPrimaryInteractiveClass,
        row
          ? "w-2.5 -translate-x-1/2 cursor-col-resize after:inset-y-0 after:left-1/2 after:w-(--line-width) hover:after:w-px focus-visible:after:w-px active:after:w-px pointer-coarse:w-5"
          : "h-2.5 -translate-y-1/2 cursor-row-resize after:inset-x-0 after:top-1/2 after:h-(--line-width) hover:after:h-px focus-visible:after:h-px active:after:h-px pointer-coarse:h-5",
        hidden && "invisible"
      )}
      onDoubleClick={onDoubleClick}
      onKeyDown={(event) => {
        const less = row ? "ArrowLeft" : "ArrowUp"
        const more = row ? "ArrowRight" : "ArrowDown"
        if (event.key !== less && event.key !== more) return
        event.preventDefault()
        const delta = event.shiftKey ? 48 : 16
        onCommit(begin()(event.key === more ? delta : -delta))
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        const read = (source: { clientX: number; clientY: number }) =>
          row ? source.clientX : source.clientY
        const start = read(event)
        const clamp = begin()
        let delta = 0
        const userSelect = document.body.style.userSelect
        document.body.style.userSelect = "none"
        const removeCursor = installGlobalResizeCursor(
          row
            ? getSidebarHorizontalResizeCursor()
            : getSidebarVerticalResizeCursor()
        )
        const move = (moveEvent: PointerEvent) => {
          delta = clamp(read(moveEvent) - start)
          onPreview(delta)
        }
        const stop = () => {
          stopDrag.current = null
          removeCursor()
          document.body.style.userSelect = userSelect
          document.removeEventListener("pointermove", move)
          document.removeEventListener("pointerup", end)
          document.removeEventListener("pointercancel", end)
        }
        const end = () => {
          stop()
          if (delta !== 0) onCommit(delta)
          onPreview(null)
        }
        stopDrag.current = () => {
          stop()
          onPreview(null)
        }
        document.addEventListener("pointermove", move)
        document.addEventListener("pointerup", end)
        document.addEventListener("pointercancel", end)
      }}
    />
  )
}
