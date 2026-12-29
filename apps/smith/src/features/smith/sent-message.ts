import * as React from "react"

/** The time of the way from the composer: more for a longer way, but not much. */
export function sentMessageDuration(distance: number) {
  return Math.min(600, 400 + distance * 0.3)
}

/**
 * The way of a light spring: 0 at the start, 1 at the end, and about 1% too
 * far before it settles.
 */
export function springProgress(time: number) {
  if (time >= 1) return 1
  const damping = 0.82
  const decay = 6.5
  const swing = (decay * Math.sqrt(1 - damping * damping)) / damping
  return (
    1 -
    Math.exp(-decay * time) *
      (Math.cos(swing * time) + (decay / swing) * Math.sin(swing * time))
  )
}

const STEPS = 40

/** From an offset to the place of the element. It fades in on the first part. */
function flightKeyframes(x: number, y: number): Array<Keyframe> {
  return Array.from({ length: STEPS + 1 }, (_, step) => {
    const time = step / STEPS
    const rest = 1 - springProgress(time)
    return {
      transform: `translate(${x * rest}px, ${y * rest}px)`,
      opacity: Math.min(1, time / 0.15),
      // In front of an answer that is already there.
      zIndex: 1,
    }
  })
}

type Point = { x: number; y: number }

let sent: { text: string; at: number; from?: Point } | undefined

/** Where the text of an element starts, inside its padding. */
function textOrigin(element: Element): Point {
  const box = element.getBoundingClientRect()
  const style = getComputedStyle(element)
  return {
    x: box.left + parseFloat(style.paddingLeft),
    y: box.top + parseFloat(style.paddingTop),
  }
}

function composerTextOrigin() {
  if (typeof document === "undefined") return undefined
  // The composers of the other machines are in the page too, without a box.
  const field = Array.from(
    document.querySelectorAll('textarea[name="prompt"]')
  ).find((element) => element.getClientRects().length > 0)
  return field && textOrigin(field)
}

/**
 * The user sent a message: its row comes in from the composer. Call it while
 * the text is still in the composer.
 */
export function noteSentMessage(text: string, now = performance.now()) {
  sent = { text, at: now, from: composerTextOrigin() }
}

/**
 * How long ago a message was sent, or undefined when its animation is over. A
 * row that takes the place of another one (the first message of a new agent
 * gets a new row from the server) goes on from there. All other rows that come
 * into the page, for example older messages, do not animate.
 */
export function sentMessageAge(text: string, now = performance.now()) {
  if (sent?.text !== text) return undefined
  const age = now - sent.at
  return age < sentMessageDuration(Infinity) ? age : undefined
}

/**
 * A copy of the message for the part of its way over the composer: the
 * conversation ends at the composer, and cuts the message off there. The copy
 * shows only what is below that edge, so the two look like one message.
 */
function copyOverComposer(row: HTMLElement, viewport: DOMRect) {
  const box = row.getBoundingClientRect()
  const style = getComputedStyle(row)
  const layer = document.createElement("div")
  layer.setAttribute("aria-hidden", "true")
  layer.inert = true
  layer.dataset.sentMessageCopy = ""
  Object.assign(layer.style, {
    position: "fixed",
    top: `${viewport.bottom}px`,
    bottom: "0",
    left: `${viewport.left}px`,
    width: `${viewport.width}px`,
    overflow: "clip",
    pointerEvents: "none",
    zIndex: "20",
    fontSize: style.fontSize,
    lineHeight: style.lineHeight,
    color: style.color,
  })
  const copy = row.cloneNode(true) as HTMLElement
  Object.assign(copy.style, {
    position: "absolute",
    top: `${box.top - viewport.bottom}px`,
    left: `${box.left - viewport.left}px`,
    width: `${box.width}px`,
  })
  layer.append(copy)
  document.body.append(layer)
  return { layer, content: copy.firstElementChild }
}

/**
 * Moves a message that the user just sent from its text in the composer to its
 * place. Only `transform` changes, so the conversation does not move, and the
 * message stays with it when it scrolls. The content of the scroller has
 * `overflow-y: clip`: without it, the message below the end makes the
 * conversation longer while it moves.
 */
export function useSentMessageAnimation(text: string) {
  const ref = React.useRef<HTMLDivElement>(null)
  const [age] = React.useState(() => sentMessageAge(text))
  React.useLayoutEffect(() => {
    const element = ref.current
    // The row does not move, so it says where the message belongs.
    const row = element?.parentElement
    const bubble = element?.querySelector('[data-slot="bubble-content"]')
    const from = sent?.from
    if (age === undefined || !element || !row || !bubble || !from) return
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const scroller = row.closest("[data-conversation-viewport]")
    if (!scroller) return
    let stop = () => {}
    const start = () => {
      stop()
      const viewport = scroller.getBoundingClientRect()
      const place = row.getBoundingClientRect()
      const moved = element.getBoundingClientRect()
      const origin = textOrigin(bubble)
      const x = from.x - (origin.x - moved.left + place.left)
      const y = from.y - (origin.y - moved.top + place.top)
      const keyframes = flightKeyframes(x, y)
      const duration = sentMessageDuration(Math.hypot(x, y))
      const { layer, content } = copyOverComposer(row, viewport)
      const animations = [element, content].flatMap((target) => {
        const animation = target?.animate(keyframes, duration)
        if (animation) animation.currentTime = age
        return animation ?? []
      })
      animations[0].onfinish = () => layer.remove()
      stop = () => {
        for (const animation of animations) animation.cancel()
        layer.remove()
      }
    }
    // At once, so the message never shows at its place first, and again when
    // the scroller has moved to it.
    start()
    const frame = requestAnimationFrame(start)
    return () => {
      cancelAnimationFrame(frame)
      stop()
    }
  }, [age])
  return ref
}
