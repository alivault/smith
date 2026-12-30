import * as React from "react"

const ENTER_MARGIN_PX = 800
const LEAVE_MARGIN_PX = 4000
const LINE_PX = 20
const MAX_GUESS_PX = 2000
const UNKNOWN_LINES = 40
const SETTLE_MS = 1500

export function useNearView({ lines, hold }: { lines: number; hold: boolean }) {
  const [near, setNear] = React.useState(false)
  const [height, setHeight] = React.useState<number | null>(null)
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
        if (!entry || entry.isIntersecting || !entry.rootBounds?.height) return
        if (entry.boundingClientRect.height > 0)
          setHeight(entry.boundingClientRect.height)
        setNear(false)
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
    measured: height !== null,
    height:
      height ??
      Math.min(MAX_GUESS_PX, Math.max(3, lines || UNKNOWN_LINES) * LINE_PX),
  }
}

export function NearView({
  view: { ref, near, measured, height },
  pending = false,
  children,
}: {
  view: ReturnType<typeof useNearView>
  pending?: boolean
  children: React.ReactNode
}) {
  const contentRef = React.useRef<HTMLDivElement>(null)
  const draws = near && !pending
  React.useEffect(() => {
    const content = contentRef.current
    const box = content?.parentElement
    if (!draws || !content || !box) return
    const enough = measured ? height - 1 : LINE_PX
    let settled = false
    const follow = () => {
      settled ||= content.offsetHeight >= enough
      if (settled && content.offsetHeight > 0)
        box.style.minHeight = `${content.offsetHeight}px`
    }
    const observer = new ResizeObserver(follow)
    observer.observe(content)
    const timer = window.setTimeout(() => {
      settled = true
      follow()
    }, SETTLE_MS)
    return () => {
      observer.disconnect()
      window.clearTimeout(timer)
    }
  }, [draws, height, measured])

  return (
    <div
      ref={ref}
      data-near-view={near ? "in" : "out"}
      style={{ minHeight: height }}
    >
      {near ? <div ref={contentRef}>{children}</div> : null}
    </div>
  )
}
