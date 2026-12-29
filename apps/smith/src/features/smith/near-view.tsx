/**
 * Content of a long list that is in the page only near the view. With all
 * files of a large branch open, the page would else have ten thousands of
 * lines, and each step gets slow.
 */
import * as React from "react"

/** How far outside of the view content comes in, and goes out again. */
const ENTER_MARGIN_PX = 800
const LEAVE_MARGIN_PX = 4000
const LINE_PX = 20
const MAX_GUESS_PX = 2000
/** The guess when the number of lines is not known. */
const UNKNOWN_LINES = 40
/** Content that got shorter than before gives its space back after this. */
const SETTLE_MS = 1500

/**
 * The scroller has `data-near-view-root`. Put `ref` on a `NearView`.
 * `hold` keeps the content in the page, for example while it has a form.
 */
export function useNearView({ lines, hold }: { lines: number; hold: boolean }) {
  const [near, setNear] = React.useState(false)
  // The height it had in the page; before that, a guess from its lines.
  const [height, setHeight] = React.useState<number | null>(null)
  // The content is drawn, so it holds its own height.
  const [settled, setSettled] = React.useState(false)
  const ref = React.useCallback((element: HTMLElement | null) => {
    if (!element) return
    const root = element.closest("[data-near-view-root]")
    const enter = new IntersectionObserver(
      (entries) => {
        if (entries.at(-1)?.isIntersecting) setNear(true)
      },
      { root, rootMargin: `${ENTER_MARGIN_PX}px 0px` }
    )
    const leave = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1)
        // Without a height, the list is hidden: that is not far away.
        if (!entry || entry.isIntersecting || !entry.rootBounds?.height) return
        if (entry.boundingClientRect.height > 0)
          setHeight(entry.boundingClientRect.height)
        setNear(false)
        setSettled(false)
      },
      { root, rootMargin: `${LEAVE_MARGIN_PX}px 0px` }
    )
    enter.observe(element)
    leave.observe(element)
    return () => {
      enter.disconnect()
      leave.disconnect()
    }
  }, [])
  return {
    ref,
    near: near || hold,
    settled,
    setSettled,
    measured: height !== null,
    height:
      height ??
      Math.min(MAX_GUESS_PX, Math.max(3, lines || UNKNOWN_LINES) * LINE_PX),
  }
}

/**
 * Keeps the height while the content is out of the page, while it loads
 * (`pending`) and until it is drawn, which can be some frames later. Else
 * what is below comes near and loads too, and a moment without height makes
 * WebKit move the reader away when it corrects the scroll position.
 */
export function NearView({
  view: { ref, near, settled, setSettled, measured, height },
  pending = false,
  children,
}: {
  view: ReturnType<typeof useNearView>
  pending?: boolean
  children: React.ReactNode
}) {
  const contentRef = React.useRef<HTMLDivElement>(null)
  const waits = near && !pending && !settled
  React.useEffect(() => {
    const content = contentRef.current
    if (!waits || !content) return
    const enough = measured ? height - 1 : LINE_PX
    const observer = new ResizeObserver(() => {
      if (content.offsetHeight >= enough) setSettled(true)
    })
    observer.observe(content)
    const timer = window.setTimeout(() => setSettled(true), SETTLE_MS)
    return () => {
      observer.disconnect()
      window.clearTimeout(timer)
    }
  }, [height, measured, setSettled, waits])

  return (
    <div
      ref={ref}
      data-near-view={near ? "in" : "out"}
      style={near && settled ? undefined : { minHeight: height }}
    >
      {near ? <div ref={contentRef}>{children}</div> : null}
    </div>
  )
}
