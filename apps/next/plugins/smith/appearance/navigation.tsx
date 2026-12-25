import { ArrowUpIcon, ArrowDownIcon } from "../ui/icons.ts"
import { Button } from "../ui/button.tsx"
import { createPortal } from "@earendil-works/pi-roam/v1/web"
import { useLayoutEffect, useState } from "react"
import { neighbors } from "./jumps.ts"

// Keep the runtime's own scroller, keyboard, follow-end logic and history
// loading. Only portal into the controls alongside the built-in latest button.
export function Navigation({ end }: { end: Element }) {
  const host = end.parentElement
  const scroller = host?.parentElement?.querySelector<HTMLElement>(
    ":scope > [data-transcript-scroller]"
  )
  if (!host || !scroller) return null
  return createPortal(<Jumps viewport={scroller} />, host)
}
function targets(viewport: HTMLElement, rows: Element[]) {
  if (
    !viewport.clientHeight ||
    viewport.scrollHeight - viewport.clientHeight < 2
  )
    return {}
  const y = viewport.getBoundingClientRect().top + 24
  const { previous, next } = neighbors(
    rows.length,
    (i) => rows[i]!.getBoundingClientRect().top - y
  )
  const reversed = viewport.hasAttribute("data-reversed")
  const range = viewport.scrollHeight - viewport.clientHeight
  const offset = viewport.scrollTop + (reversed ? range : 0)
  return {
    previous: offset > 1 ? previous : undefined,
    next: range - offset > 1 ? next : undefined,
  }
}
const own = '[data-transcript-user="own"]'
function Jumps({ viewport }: { viewport: HTMLElement }) {
  const [shown, show] = useState(0)
  useLayoutEffect(() => {
    let raf = 0,
      dirty = true,
      rows: Element[] = []
    const measure = () => {
      raf = 0
      if (dirty) {
        rows = Array.from(viewport.querySelectorAll(own))
        dirty = false
      }
      const { previous, next } = targets(viewport, rows)
      show((previous !== undefined ? 1 : 0) | (next !== undefined ? 2 : 0))
    }
    const update = () => {
      if (!raf) raf = requestAnimationFrame(measure)
    }
    const observer = new ResizeObserver(update)
    observer.observe(viewport)
    if (viewport.firstElementChild) observer.observe(viewport.firstElementChild)
    const content = new MutationObserver((records) => {
      if (
        records.some(
          (r) =>
            r.target === viewport.firstElementChild ||
            r.type === "attributes" ||
            [...r.addedNodes, ...r.removedNodes].some(
              (n) =>
                n instanceof Element && (n.matches(own) || n.querySelector(own))
            )
        )
      ) {
        dirty = true
        update()
      }
    })
    content.observe(viewport, {
      subtree: true,
      childList: true,
      attributeFilter: ["data-transcript-user"],
    })
    viewport.addEventListener("scroll", update, { passive: true })
    update()
    return () => {
      observer.disconnect()
      content.disconnect()
      viewport.removeEventListener("scroll", update)
      cancelAnimationFrame(raf)
    }
  }, [viewport])
  function button(direction: "previous" | "next") {
    const name = `Jump to your ${direction} message`
    return (
      <Button
        variant="secondary"
        size="icon"
        className="rounded-full border-border bg-muted text-foreground hover:bg-sidebar-accent"
        aria-label={name}
        title={name}
        type="button"
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => {
          const top = targets(
            viewport,
            Array.from(viewport.querySelectorAll(own))
          )[direction]
          if (top !== undefined) {
            viewport.focus({ preventScroll: true })
            viewport.scrollBy({ top, behavior: "instant" })
          }
        }}
      >
        {direction === "next" ? <ArrowDownIcon /> : <ArrowUpIcon />}
      </Button>
    )
  }
  if (!shown) return null
  return (
    <div data-smith-jumps="">
      {shown & 1 ? button("previous") : null}
      {shown & 2 ? button("next") : null}
    </div>
  )
}
