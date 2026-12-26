import { Tabs } from "@earendil-works/elanor-react"
import { componentOf } from "@earendil-works/pi-roam/v1/web"
import {
  PaneTab,
  PaneTabBar,
  PaneTabMenu,
  type PaneTabBarProps,
} from "@earendil-works/pi-roam/v1/web/layout"
import { Fragment, useLayoutEffect, useRef, useState } from "react"
import { ArrowLeftIcon, ArrowRightIcon } from "../ui/icons.ts"
import { ToolButton } from "../ui/toolbar.tsx"
import { ConversationTitle } from "./conversation-title.tsx"
import styles from "./bands.module.css"

// Let the native tabs own dragging, context menus, keyboard selection, close
// and pending-tab behavior. In an overflowing group only, page by whole tabs.
function Band({
  band,
  tabs,
  focused,
  insertBefore,
  end,
  actions,
}: PaneTabBarProps) {
  const host = useRef<HTMLDivElement>(null)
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
    if (rect.right > box.right + 1) strip.scrollLeft += rect.right - box.right
    else if (rect.left < box.left - 1) strip.scrollLeft += rect.left - box.left
  }
  useLayoutEffect(() => {
    const rail = host.current,
      strip = viewport.current
    if (!rail || !strip) return
    const list = strip.querySelector<HTMLElement>("[role=tablist]")
    if (!list) return
    const end = rail.querySelector<HTMLElement>("[data-pane-group-end]")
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
      const available = rail.clientWidth - (end?.offsetWidth ?? 0)
      if (available <= 0) return
      rail.removeAttribute("data-paged")
      const count = list.querySelectorAll("[data-pane-tab]").length
      const unit =
        parseFloat(getComputedStyle(document.documentElement).fontSize) / 16
      const minimal = count < 2 || available < 164 * unit
      // Keep the ordinary strip at its natural width until it stops fitting.
      if (list.scrollWidth > available + 1) {
        rail.dataset.paged = minimal ? "small" : "arrows"
        const width = strip.getBoundingClientRect().width
        const visible = Math.min(
          count,
          Math.max(1, Math.floor((width + 4) / (100 * unit)))
        )
        rail.style.setProperty(
          "--smith-slot",
          `${(width + 4) / Math.max(visible, 1) - 4}px`
        )
      }
      const shown = strip
        .querySelector("[data-active]")
        ?.getAttribute("data-pane-tab")
      if (shown) reveal(shown)
      mark()
    }
    const observer = new ResizeObserver(layout)
    observer.observe(rail)
    if (end) observer.observe(end)
    document.fonts.addEventListener("loadingdone", layout)
    strip.addEventListener("scroll", mark, { passive: true })
    layout()
    return () => {
      observer.disconnect()
      document.fonts.removeEventListener("loadingdone", layout)
      strip.removeEventListener("scroll", mark)
    }
  }, [signature, hasEnd])
  useLayoutEffect(() => {
    if (active) reveal(active)
  }, [active])
  function step(delta: number) {
    const strip = viewport.current
    const first = strip?.querySelector("[data-pane-tab]")
    if (!first || !strip) return
    strip.scrollBy({
      left: delta * (first.getBoundingClientRect().width + 4),
      behavior: "instant",
    })
  }
  const insert = <span data-pane-insert="" className={styles.insert} />
  return (
    <>
      <div
        {...band}
        className={styles.band}
        data-focused={focused ? "" : undefined}
        data-pane-solo={tabs.length === 1 ? active : undefined}
      >
        <div ref={host} className={styles.rail} data-smith-band="">
          <ToolButton
            label="Scroll tabs left"
            className={styles.left}
            aria-disabled={!edges.left}
            tabIndex={edges.left ? 0 : -1}
            onClick={() => edges.left && step(-1)}
          >
            <ArrowLeftIcon />
          </ToolButton>
          <Tabs.Root className={styles.root} value={active ?? null}>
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
          <ToolButton
            label="Scroll tabs right"
            className={styles.right}
            aria-disabled={!edges.right}
            tabIndex={edges.right ? 0 : -1}
            onClick={() => edges.right && step(1)}
          >
            <ArrowRightIcon />
          </ToolButton>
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
