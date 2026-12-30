/**
 * A jump takes over from the momentum of a scroll. After a fling, the system
 * goes on to scroll for up to 3 seconds, and would carry the reader away from
 * the place of the jump. The page cannot stop it: a browser lets a page cancel
 * a wheel event only at the start of a gesture. So the conversation does not
 * scroll by hand (`overflow: hidden`) until the fling is over; a script can
 * still move it.
 *
 * - Touch: a few frames are enough. The browser drops the momentum of a
 *   scroller that does not scroll. It must see it: on and off again in one
 *   task does nothing.
 * - Trackpad: the rest of the fling comes as wheel events, so the hold lasts
 *   until they end or a new gesture of the reader starts.
 */

/** A scroll this long ago can still have momentum, also on a busy page. */
const MOVED_RECENTLY_MS = 300
/** How long the browser needs to see that the conversation does not scroll. */
const HOLD_FRAMES = 4
/** No wheel event in this many ticks: the fling is over. */
const TICK_MS = 40
const QUIET_TICKS = 3
/** For a wheel that never stops. */
const LONGEST_HOLD_MS = 5000
/** Events in a row that are faster than the fling: a new gesture. */
const FASTER_EVENTS = 3

/**
 * Tells the wheel events of a fling from a new gesture: momentum only gets
 * slower. It compares speeds and not distances, because a busy page gets
 * several events as one.
 */
export function createFlingFilter() {
  let last: { at: number; delta: number } | undefined
  let slowest = Number.POSITIVE_INFINITY
  let faster = 0
  /** Whether the event belongs to the fling. */
  return (delta: number, at: number) => {
    const before = last
    if (delta !== 0) last = { at, delta }
    if (!before || delta === 0) return true
    if (Math.sign(delta) !== Math.sign(before.delta)) return false
    // Less than a frame apart: the clock is too rough for a speed.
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

/** When each conversation moved last, by a wheel or in another way. */
const movedAt = new WeakMap<HTMLElement, number>()
const holds = new WeakMap<HTMLElement, () => void>()

/** Note when `viewport` moves, for `stopScrollMomentum`. */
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

/** Stop what is left of a fling, so that a jump lands where it should. */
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
  // On the window: the pointer is on the button now, not on the conversation.
  const onWheel = (event: WheelEvent) => {
    if (!event.isTrusted) return
    quiet = 0
    if (!isFling(event.deltaY, event.timeStamp)) {
      release()
      return
    }
    // The scroller would take it for the reader and stop following the end.
    event.stopImmediatePropagation()
  }
  // The reader scrolls again: a finger (which also ends the momentum), the
  // scroll bar, or a key.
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
  // Ticks and not one timeout: after a busy moment, a timeout comes before the
  // wheel events that waited for the page.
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
  // A scroll bar that takes space keeps it.
  viewport.style.scrollbarGutter = "stable"
  frame = window.requestAnimationFrame(countFrames)
  window.addEventListener("wheel", onWheel, { capture: true, passive: true })
  window.addEventListener("pointerdown", onPointerDown, { capture: true })
  window.addEventListener("keydown", onKeyDown, { capture: true })
}
