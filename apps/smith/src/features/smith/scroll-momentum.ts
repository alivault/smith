const MOVED_RECENTLY_MS = 300
const HOLD_FRAMES = 4
const TICK_MS = 40
const QUIET_TICKS = 3
const LONGEST_HOLD_MS = 5000
const FASTER_EVENTS = 3

export function createFlingFilter() {
  let last: { at: number; delta: number } | undefined
  let slowest = Number.POSITIVE_INFINITY
  let faster = 0
  return (delta: number, at: number) => {
    const before = last
    if (delta !== 0) last = { at, delta }
    if (!before || delta === 0) return true
    if (Math.sign(delta) !== Math.sign(before.delta)) return false
    const speed = Math.abs(delta) / Math.max(4, at - before.at)
    faster = speed > slowest * 1.6 + 0.15 ? faster + 1 : 0
    if (faster === 0) slowest = Math.min(slowest, speed)
    return faster < FASTER_EVENTS
  }
}

const SCROLL_KEYS = new Set([
  " ",
  "ArrowDown",
  "ArrowUp",
  "End",
  "Home",
  "PageDown",
  "PageUp",
])

const movedAt = new WeakMap<HTMLElement, number>()
const holds = new WeakMap<HTMLElement, () => void>()

export function trackScrollMomentum(viewport: HTMLElement) {
  const onMove = () => movedAt.set(viewport, performance.now())
  const onWheel = (event: WheelEvent) => {
    if (event.isTrusted) onMove()
  }
  viewport.addEventListener("scroll", onMove, { passive: true })
  viewport.addEventListener("wheel", onWheel, { capture: true, passive: true })
  return () => {
    viewport.removeEventListener("scroll", onMove)
    viewport.removeEventListener("wheel", onWheel, { capture: true })
    holds.get(viewport)?.()
  }
}

export function stopScrollMomentum(viewport: HTMLElement) {
  holds.get(viewport)?.()
  const moved = movedAt.get(viewport)
  if (moved === undefined || performance.now() - moved > MOVED_RECENTLY_MS) {
    return
  }

  const isFling = createFlingFilter()
  const start = performance.now()
  let frame = 0
  let frames = 0
  let quiet = 0

  const release = () => {
    if (holds.get(viewport) !== release) return
    holds.delete(viewport)
    viewport.style.overflowY = ""
    viewport.style.scrollbarGutter = ""
    window.cancelAnimationFrame(frame)
    window.clearInterval(timer)
    window.removeEventListener("wheel", onWheel, { capture: true })
    window.removeEventListener("pointerdown", onPointerDown, { capture: true })
    window.removeEventListener("keydown", onKeyDown, { capture: true })
  }
  const onWheel = (event: WheelEvent) => {
    if (!event.isTrusted) return
    quiet = 0
    if (!isFling(event.deltaY, event.timeStamp)) {
      release()
      return
    }
    event.stopImmediatePropagation()
  }
  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === "touch" || event.target === viewport) release()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (SCROLL_KEYS.has(event.key)) release()
  }
  const countFrames = () => {
    frames += 1
    if (frames < HOLD_FRAMES) frame = window.requestAnimationFrame(countFrames)
  }
  const timer = window.setInterval(() => {
    quiet += 1
    if (
      (quiet >= QUIET_TICKS && frames >= HOLD_FRAMES) ||
      performance.now() - start > LONGEST_HOLD_MS
    )
      release()
  }, TICK_MS)

  holds.set(viewport, release)
  viewport.style.overflowY = "hidden"
  viewport.style.scrollbarGutter = "stable"
  frame = window.requestAnimationFrame(countFrames)
  window.addEventListener("wheel", onWheel, { capture: true, passive: true })
  window.addEventListener("pointerdown", onPointerDown, { capture: true })
  window.addEventListener("keydown", onKeyDown, { capture: true })
}
