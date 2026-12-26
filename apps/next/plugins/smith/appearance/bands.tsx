import { Tabs } from "@earendil-works/elanor-react"
import { componentOf } from "@earendil-works/pi-roam/v1/web"
import {
  PaneTab,
  PaneTabBar,
  PaneTabMenu,
  type PaneTabBarProps,
} from "@earendil-works/pi-roam/v1/web/layout"
import { Fragment, useLayoutEffect, useRef, useState } from "react"
import { ConversationTitle } from "./conversation-title.tsx"
import styles from "./bands.module.css"

// Let the native tabs own dragging, context menus, keyboard selection, close
// and pending-tab behavior. Tabs that do not fit scroll, and fade at the edge
// that hides them, as in Smith.
const fade = 32
function Band({
  band,
  tabs,
  focused,
  insertBefore,
  end,
  actions,
}: PaneTabBarProps) {
  const viewport = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ left: false, right: false })
  const hasEnd = end != null
  const active = tabs.find((tab) => tab.active)?.pane
  const signature = JSON.stringify(
    tabs.map((tab) => [
      tab.pane,
      tab.title,
      tab.closable,
      tab.unseen,
      Boolean(tab.icon),
    ])
  )
  function reveal(pane: string) {
    const strip = viewport.current
    const item = strip?.querySelector(`[data-pane-tab="${CSS.escape(pane)}"]`)
    if (!strip || !item) return
    const box = strip.getBoundingClientRect(),
      rect = item.getBoundingClientRect()
    // Clear of the fades. At either end there is none, and no more to scroll.
    if (rect.right > box.right - fade)
      strip.scrollLeft += rect.right - box.right + fade
    else if (rect.left < box.left + fade)
      strip.scrollLeft += rect.left - box.left - fade
  }
  useLayoutEffect(() => {
    const strip = viewport.current
    if (!strip) return
    const list = strip.querySelector<HTMLElement>("[role=tablist]")
    if (!list) return
    const mark = () => {
      const off = Math.abs(strip.scrollLeft)
      const rtl = getComputedStyle(strip).direction === "rtl"
      const more = off + strip.clientWidth < strip.scrollWidth - 1
      const left = rtl ? more : off > 1,
        right = rtl ? off > 1 : more
      setEdges((prev) =>
        prev.left === left && prev.right === right ? prev : { left, right }
      )
    }
    const layout = () => {
      const shown = strip
        .querySelector("[data-active]")
        ?.getAttribute("data-pane-tab")
      if (shown) reveal(shown)
      mark()
    }
    // A mouse with one wheel scrolls them too.
    const wheel = (event: WheelEvent) => {
      if (event.deltaX || event.shiftKey || event.ctrlKey || !event.deltaY)
        return
      if (strip.scrollWidth <= strip.clientWidth + 1) return
      event.preventDefault()
      strip.scrollLeft += event.deltaY
    }
    const observer = new ResizeObserver(layout)
    observer.observe(strip)
    observer.observe(list)
    strip.addEventListener("scroll", mark, { passive: true })
    strip.addEventListener("wheel", wheel, { passive: false })
    layout()
    return () => {
      observer.disconnect()
      strip.removeEventListener("scroll", mark)
      strip.removeEventListener("wheel", wheel)
    }
  }, [signature])
  useLayoutEffect(() => {
    if (active) reveal(active)
  }, [active])
  const insert = <span data-pane-insert="" className={styles.insert} />
  return (
    <>
      <div
        {...band}
        className={styles.band}
        data-focused={focused ? "" : undefined}
        data-pane-solo={tabs.length === 1 ? active : undefined}
      >
        <div className={styles.rail} data-smith-band="">
          <Tabs.Root
            className={styles.root}
            value={active ?? null}
            data-fade-left={edges.left || undefined}
            data-fade-right={edges.right || undefined}
          >
            <div className={styles.viewport} ref={viewport}>
              <Tabs.List aria-label="Pane tabs" className={styles.list}>
                {tabs.map((tab, index) => (
                  <Fragment key={tab.pane}>
                    {insertBefore === tab.pane ? insert : null}
                    <PaneTab
                      tab={tab}
                      index={index}
                      tabs={tabs}
                      actions={actions}
                    />
                  </Fragment>
                ))}
                {insertBefore === null ? insert : null}
              </Tabs.List>
            </div>
          </Tabs.Root>
          {hasEnd && (
            <span data-pane-group-end="" className={styles.end}>
              {end}
            </span>
          )}
        </div>
        {active && (
          <PaneTabMenu
            tabs={tabs}
            shown={active}
            onShow={(pane) => {
              reveal(pane)
              actions.show(pane)
            }}
            onClose={actions.close}
          />
        )}
      </div>
      {active === "transcript" && <ConversationTitle />}
    </>
  )
}
export const smithBands = componentOf(PaneTabBar, Band, { replaces: true })
