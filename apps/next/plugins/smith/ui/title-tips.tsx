import { type ComponentProps, useEffect, useState } from "react"
import { tipDelay } from "./tip-delay.ts"
import { Tooltip, TooltipContent } from "./tooltip.tsx"

type Tip = {
  text: string
  side: "top" | "bottom"
  anchor: ComponentProps<typeof TooltipContent>["anchor"]
}
/** From here a tip is at the pointer, not at the middle of a wide row. */
const wide = 240

const cut = (each: Element) =>
  each.scrollWidth > each.clientWidth + 1 &&
  getComputedStyle(each).overflowX !== "visible"
/** The text is there already, and none of it is cut off. */
function readable(element: Element, text: string) {
  const plain = (text: string | null) => (text ?? "").replace(/\s+/g, "")
  return (
    plain(element.textContent) === plain(text) &&
    ![element, ...element.querySelectorAll("*")].some(cut)
  )
}

/**
 * Shows every `title` of the page, Roam's too, as one of Smith's tooltips. The
 * browser's own has another look and comes late. It is held back while the
 * pointer is there: the element has its title again afterwards.
 */
export function TitleTips() {
  const [tip, setTip] = useState<Tip>()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    let over: { element: HTMLElement; text: string; named: boolean } | undefined
    let timer: ReturnType<typeof setTimeout>
    let x = 0
    const hide = () => {
      clearTimeout(timer)
      setOpen(false)
    }
    function take(element: HTMLElement) {
      const text = element.title
      element.removeAttribute("title")
      return text
    }
    // React writes a title again only when it is another one.
    const changes = new MutationObserver(() => {
      if (!over?.element.hasAttribute("title")) return
      over.text = take(over.element)
      changes.takeRecords()
      if (over.named) over.element.setAttribute("aria-label", over.text)
      const { text } = over
      setTip((now) => now && { ...now, text })
      if (!text) hide()
    })
    function leave() {
      hide()
      changes.disconnect()
      if (!over) return
      const { element, text, named } = over
      over = undefined
      if (!element.hasAttribute("title")) element.title = text
      if (named) element.removeAttribute("aria-label")
    }
    function enter({ target, pointerType, buttons, clientX }: PointerEvent) {
      x = clientX
      if (pointerType !== "mouse" || !(target instanceof Element))
        return leave()
      if (over?.element.isConnected && over.element.contains(target)) {
        // Something inside may have a title or a tooltip of its own.
        const inner = target.closest("[title], [data-base-ui-tooltip-trigger]")
        if (!inner || !over.element.contains(inner) || inner === over.element)
          return
      }
      leave()
      const element = target.closest<HTMLElement>("[title]")
      if (!element?.title || element instanceof HTMLIFrameElement || buttons)
        return
      const text = take(element)
      const named = !element.ariaLabel && !element.textContent?.trim()
      if (named) element.setAttribute("aria-label", text)
      over = { element, text, named }
      changes.observe(element, { attributeFilter: ["title"] })
      // One is enough.
      if (target.closest("[data-base-ui-tooltip-trigger]")) return
      timer = setTimeout(() => {
        if (!over || !element.isConnected || readable(element, over.text))
          return
        const at = x
        setTip({
          text: over.text,
          // Not over the message that the buttons are of.
          side: element.closest("[data-transcript-actions]") ? "bottom" : "top",
          anchor:
            element.offsetWidth > wide
              ? {
                  getBoundingClientRect() {
                    const { top, height } = element.getBoundingClientRect()
                    return new DOMRect(at, top, 0, height)
                  },
                }
              : element,
        })
        setOpen(true)
      }, tipDelay)
    }
    const move = (event: PointerEvent) => {
      x = event.clientX
    }
    const root = document.documentElement
    root.addEventListener("pointerover", enter)
    root.addEventListener("pointermove", move, { passive: true })
    root.addEventListener("pointerleave", leave)
    window.addEventListener("pointerdown", hide, true)
    window.addEventListener("keydown", hide, true)
    window.addEventListener("scroll", hide, true)
    window.addEventListener("blur", leave)
    return () => {
      leave()
      root.removeEventListener("pointerover", enter)
      root.removeEventListener("pointermove", move)
      root.removeEventListener("pointerleave", leave)
      window.removeEventListener("pointerdown", hide, true)
      window.removeEventListener("keydown", hide, true)
      window.removeEventListener("scroll", hide, true)
      window.removeEventListener("blur", leave)
    }
  }, [])
  return (
    <Tooltip open={open && !!tip}>
      <TooltipContent
        anchor={tip?.anchor}
        side={tip?.side}
        // Also over a dialog.
        positionerClassName="z-(--semantic-number-layer-overlay)"
      >
        {tip?.text}
      </TooltipContent>
    </Tooltip>
  )
}
