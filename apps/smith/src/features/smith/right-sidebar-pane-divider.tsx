import * as React from "react"

import { resizeRailPrimaryInteractiveClass } from "@/components/ui/resize-rail"
import type { LayoutDivider } from "@/features/smith/right-sidebar-layout"
import {
  getSidebarHorizontalResizeCursor,
  getSidebarVerticalResizeCursor,
  installGlobalResizeCursor,
} from "@/hooks/use-sidebar-resize"
import { cn } from "@/lib/utils"

/** The line between two panes. It resizes them, as the sidebar's edge does. */
export function PaneDivider({
  clampShare,
  divider,
  onCommit,
  onPreview,
  readSpace,
}: {
  /** The nearest share that keeps the least size of the panes. */
  clampShare: (share: number) => number
  divider: LayoutDivider
  /** Keep a share. */
  onCommit: (share: number) => void
  /** Show a share while the pointer drags; null ends the drag. */
  onPreview: (share: number | null) => void
  /** The space of the two panes, in pixels. */
  readSpace: () => number
}) {
  const row = divider.direction === "row"
  const stopDrag = React.useRef<(() => void) | null>(null)
  // A divider that goes away in a drag ends the drag of the document.
  React.useEffect(() => () => stopDrag.current?.(), [])

  return (
    <div
      role="separator"
      aria-label="Resize panes"
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(divider.share * 100)}
      tabIndex={0}
      style={{
        left: `${divider.x * 100}%`,
        top: `${divider.y * 100}%`,
        [row ? "height" : "width"]: `${divider.length * 100}%`,
      }}
      className={cn(
        "absolute z-20 touch-none bg-transparent outline-hidden after:absolute after:bg-border/70 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-1",
        resizeRailPrimaryInteractiveClass,
        row
          ? "w-2.5 -translate-x-1/2 cursor-col-resize after:inset-y-0 after:left-1/2 after:w-px pointer-coarse:w-5"
          : "h-2.5 -translate-y-1/2 cursor-row-resize after:inset-x-0 after:top-1/2 after:h-px pointer-coarse:h-5"
      )}
      onDoubleClick={() => onCommit(clampShare(0.5))}
      onKeyDown={(event) => {
        const less = row ? "ArrowLeft" : "ArrowUp"
        const more = row ? "ArrowRight" : "ArrowDown"
        if (event.key !== less && event.key !== more) return
        event.preventDefault()
        const delta = (event.shiftKey ? 48 : 16) / readSpace()
        onCommit(
          clampShare(divider.share + (event.key === more ? delta : -delta))
        )
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        event.preventDefault()
        const read = (source: { clientX: number; clientY: number }) =>
          row ? source.clientX : source.clientY
        const start = read(event)
        const space = readSpace()
        let share = divider.share
        const userSelect = document.body.style.userSelect
        document.body.style.userSelect = "none"
        const removeCursor = installGlobalResizeCursor(
          row
            ? getSidebarHorizontalResizeCursor()
            : getSidebarVerticalResizeCursor()
        )
        const move = (moveEvent: PointerEvent) => {
          share = clampShare(divider.share + (read(moveEvent) - start) / space)
          onPreview(share)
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
          if (share !== divider.share) onCommit(share)
          onPreview(null)
        }
        stopDrag.current = stop
        document.addEventListener("pointermove", move)
        document.addEventListener("pointerup", end)
        document.addEventListener("pointercancel", end)
      }}
    />
  )
}
