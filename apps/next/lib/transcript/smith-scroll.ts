// A block of code in a step has a height, and scrolls (as Smith's). While its
// tool runs it stays at the newest line, until the reader scrolls up in it.
// lib/steps-patch.mjs puts this file in Roam's transcript and tools plugins.
import { useEffect, useLayoutEffect, useRef } from "react"

/** For the ref of Elanor's `CodeSnippet`, whose first child scrolls. */
export function useSmithScroll(code: string, live: boolean) {
  const root = useRef<HTMLDivElement>(null)
  const follows = useRef(true)
  useLayoutEffect(() => {
    const box = root.current?.firstElementChild
    if (box && live && follows.current) box.scrollTop = box.scrollHeight
  }, [code, live])
  useEffect(() => {
    const box = root.current?.firstElementChild as HTMLElement | null
    if (!box) return
    const below = () => box.scrollHeight - box.clientHeight - box.scrollTop
    // The conversation would take a scroll in here for its own, and not follow
    // its end any more.
    const keep = (event: Event, up: boolean) => {
      if (up ? box.scrollTop > 0 : below() >= 1) event.stopPropagation()
    }
    let touchY = 0
    const stop = new AbortController()
    const options = { passive: true, signal: stop.signal }
    box.addEventListener(
      "scroll",
      () => (follows.current = below() < 2),
      options
    )
    box.addEventListener(
      "wheel",
      (event) => event.deltaY && keep(event, event.deltaY < 0),
      options
    )
    box.addEventListener(
      "touchstart",
      (event) => (touchY = event.touches[0]?.clientY ?? 0),
      options
    )
    box.addEventListener(
      "touchmove",
      (event) => keep(event, (event.touches[0]?.clientY ?? 0) > touchY),
      options
    )
    return () => stop.abort()
  }, [])
  return root
}
