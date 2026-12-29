import * as React from "react"

/** The time of the way from the composer: more for a longer way, but not much. */
export function sentMessageDuration(distance: number) {
  return Math.min(500, 300 + distance * 0.3)
}

let sent: { text: string; at: number } | undefined

/** The user sent a message: its row comes in from the composer. */
export function noteSentMessage(text: string, now = performance.now()) {
  sent = { text, at: now }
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
 * Moves a message that the user just sent from the composer to its place. The
 * composer begins where the conversation ends, so the message comes out of its
 * top edge. Only `transform` changes, so the conversation does not move, and
 * the message stays with it when it scrolls. The content of the scroller has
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
    if (age === undefined || !element || !row) return
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const viewport = row.closest("[data-conversation-viewport]")
    if (!viewport) return
    let animation: Animation | undefined
    const start = () => {
      animation?.cancel()
      const distance =
        viewport.getBoundingClientRect().bottom -
        row.getBoundingClientRect().top
      if (distance <= 0) return
      animation = element.animate(
        // In front of an answer that is already there.
        [
          { transform: `translateY(${distance}px)`, zIndex: 1 },
          { transform: "none", zIndex: 1 },
        ],
        {
          duration: sentMessageDuration(distance),
          easing: "cubic-bezier(0.3, 0.7, 0.2, 1)",
        }
      )
      animation.currentTime = age
    }
    // At once, so the message never shows at its place first, and again when
    // the scroller has moved to it.
    start()
    const frame = requestAnimationFrame(start)
    return () => {
      cancelAnimationFrame(frame)
      animation?.cancel()
    }
  }, [age])
  return ref
}
