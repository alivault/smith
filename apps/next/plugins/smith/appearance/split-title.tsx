import { Pi, type WorkspaceId } from "@earendil-works/pi-roam/v1"
import {
  createPortal,
  useLocate,
  useNames,
  usePageView,
} from "@earendil-works/pi-roam/v1/web"
import { useTitleRow, widestFree } from "@earendil-works/pi-roam/v1/web/chrome"
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions"
import { useLayoutEffect, useRef, useState } from "react"
import styles from "./bands.module.css"

// The host moves the bands down as a unit when one split is too narrow.
// Show the conversation in the otherwise empty row. Never reserve a region:
// doing so would keep the tabs down when the split widens again.
export function SplitTitle() {
  const page = usePageView()
  const session = page.kind === "app" ? page.target?.workspace : undefined
  const row = useTitleRow()
  const anchor = useRef<HTMLSpanElement>(null)
  const [slot, setSlot] = useState<{
    frame: HTMLElement
    session: WorkspaceId
    left: number
    width: number
    height: number
  }>()
  useLayoutEffect(() => {
    const frame = anchor.current?.closest<HTMLElement>("[data-coding-session]")
    if (!row || !frame || !session || frame.dataset.codingSession !== session)
      return
    const layout = () => {
      // The phone -> desktop transition can mount the bands just before the
      // sidebar. Never keep its old element, even for one render.
      const sidebar = frame
        .closest('[data-coding-app="desktop"]')
        ?.querySelector("[data-coding-sidebar]:not([data-collapsed])")
      const root = frame.querySelector(
        '[data-coding-area] [data-title-row="down"]'
      )
      if (!root || !sidebar) return setSlot(undefined)
      const rect = frame.getBoundingClientRect()
      const span = widestFree(row.free(), rect.left, rect.right)
      const height = parseFloat(getComputedStyle(root).paddingBlockStart)
      if (!span || span.right - span.left < 140 || height < 24)
        return setSlot(undefined)
      const left = span.left - rect.left,
        width = span.right - span.left
      setSlot((old) =>
        old?.frame === frame &&
        old.session === session &&
        old.left === left &&
        old.width === width &&
        old.height === height
          ? old
          : { frame, session, left, width, height }
      )
    }
    const observer = new ResizeObserver(layout)
    observer.observe(frame)
    const placement = new MutationObserver(layout)
    placement.observe(frame, {
      attributes: true,
      subtree: true,
      attributeFilter: ["data-title-row"],
    })

    const stop = row.watch(layout)
    layout()
    return () => {
      observer.disconnect()
      placement.disconnect()
      stop()
    }
  }, [row, session])
  return (
    <>
      <span hidden ref={anchor} />
      {slot &&
        slot.session === session &&
        createPortal(
          <div
            className={styles.caption}
            data-smith-split-title=""
            style={{ left: slot.left, width: slot.width, height: slot.height }}
          >
            <Name session={slot.session} />
          </div>,
          slot.frame
        )}
    </>
  )
}

function Name({ session }: { session: WorkspaceId }) {
  // Locate is the same authorized, live name and path as the native phone title.
  const located = useLocate({ kind: "workspace", workspace: session })
  const names = useNames()
  if (
    located.kind !== "ready" ||
    located.placement !== "workspace" ||
    located.row.kind !== SessionWorkspace.name
  )
    return null
  const place = located.path.at(-2)
  return (
    <>
      {place && place.kind !== Pi.name && (
        <small dir="auto">{names.place(place.kind, place.name)}</small>
      )}
      <strong dir="auto">
        {names.place(located.row.kind, located.row.name)}
      </strong>
    </>
  )
}
