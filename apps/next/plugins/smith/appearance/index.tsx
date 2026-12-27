import type { FacetSelf } from "@earendil-works/pi-roam/v1"
import { pageHold } from "@earendil-works/pi-roam/v1/web"
import { JumpKeys, Navigation, registerJumps } from "./navigation.tsx"
import { useLayoutEffect, useState } from "react"
import { useFormatKeys } from "../composer/keys.ts"
import { TitleTips } from "../ui/title-tips.tsx"
import { WidgetPictures } from "./widget-pictures.tsx"
import { scrollMotion } from "./scroll-motion.ts"
import "./appearance.css"
import "./menus.css"
import "./transcript.css"
import "./steps.css"
import "./panes.css"
import "../ui/generated.css"

// Apply the palette above the app: native menus and dialogs portal to the page.
function Appearance() {
  const [ends, setEnds] = useState<{ key: number; end: Element }[]>([])
  useLayoutEffect(() => {
    const root = document.documentElement
    root.setAttribute("data-smith", "")
    const ends = new Map<Element, number>()
    let next = 0
    const track = (end: Element) => {
      if (!ends.has(end)) ends.set(end, ++next)
    }
    const sync = () => {
      for (const end of ends.keys()) if (!end.isConnected) ends.delete(end)
      setEnds(Array.from(ends, ([end, key]) => ({ end, key })))
    }
    const endpoint = "[data-transcript-to-end]"
    function collect(el: Element) {
      if (el.matches(endpoint)) track(el)
      else if (el.firstElementChild)
        el.querySelectorAll(endpoint).forEach(track)
    }
    const changes = new MutationObserver((records) => {
      const before = next
      for (const record of records) {
        for (const node of record.addedNodes)
          if (node instanceof Element) collect(node)
      }
      if (before !== next || [...ends.keys()].some((el) => !el.isConnected))
        sync()
    })
    changes.observe(document.body, {
      subtree: true,
      childList: true,
    })
    collect(root)
    sync()
    return () => {
      changes.disconnect()
      root.removeAttribute("data-smith")
    }
  }, [])
  useFormatKeys()
  useLayoutEffect(scrollMotion, [])
  return (
    <>
      <TitleTips />
      <WidgetPictures />
      {ends.length > 0 && <JumpKeys />}
      {ends.map(({ key, end }) => (
        <Navigation key={key} end={end} />
      ))}
    </>
  )
}

export function registerAppearance(self: FacetSelf) {
  pageHold(self, Appearance)
  return registerJumps(self)
}
