/** The same feel as a sheet that comes up: fast at first, then slow. */
const GLIDE_MS = 380
const GLIDE_EASING = "cubic-bezier(0.33, 1, 0.68, 1)"

let sent: { text: string; at: number } | undefined

/** The user sent the first message of an agent (see `sentMessageAge`). */
export function noteSentMessage(text: string, now = performance.now()) {
  sent = { text, at: now }
}

/**
 * How long ago a message was sent, or undefined when its glide is over. The
 * first message of a new agent opens the conversation, and opens it again when
 * the server has the agent: this tells it from a message that was there, and
 * lets the glide go on.
 */
export function sentMessageAge(text: string, now = performance.now()) {
  if (sent?.text !== text) return undefined
  const age = now - sent.at
  return age < GLIDE_MS ? age : undefined
}

/**
 * How far below its place a new row starts. When the view moved, the row
 * starts where the eye expects it: where it would be without the move, but not
 * below the edge of the view. Else it rises from the foot of the view.
 */
export function glideDistance(
  view: { bottom: number },
  row: { top: number; bottom: number },
  moved: number
) {
  return moved >= 1
    ? Math.min(moved, view.bottom - row.top)
    : Math.max(0, view.bottom - row.bottom)
}

const ROWS = '[data-slot="message-scroller-item"], [data-queue-slot]'

/**
 * Glides a new row to its place, and with it what shows in the view when the
 * view moved for the row. The view itself moves at once and only `transform`
 * changes, on what is in the rows and not on the rows: the scroller and the
 * queue measure the rows. The scroller content has `overflow-y: clip`, so what
 * starts below the end does not make the conversation longer.
 *
 * Call it in the layout effect that brings the row. `rises` is false for a row
 * that was in the view before: it glides only when the view moves.
 */
export function glideNewRow(
  row: HTMLElement,
  { age = 0, rises = true }: { age?: number; rises?: boolean } = {}
) {
  const viewport = row.closest<HTMLElement>("[data-conversation-viewport]")
  if (!viewport || viewport.clientHeight === 0) return
  const before = viewport.scrollTop
  // The scroller moves the view in the microtask after the commit. This one
  // comes after it, and before the paint.
  queueMicrotask(() => {
    if (!row.isConnected) return
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const moved = viewport.scrollTop - before
    if (moved < 1 && !rises) return
    const view = viewport.getBoundingClientRect()
    const from = glideDistance(view, row.getBoundingClientRect(), moved)
    if (from < 1) return
    const rows =
      moved < 1
        ? [row]
        : [...viewport.querySelectorAll<HTMLElement>(ROWS)].filter(
            (element) => {
              const box = element.getBoundingClientRect()
              return box.top < view.bottom && box.bottom + from > view.top
            }
          )
    const gliding = new Set<Element>()
    let leader: Animation | undefined
    const glide = (element: Element) => {
      for (const part of element.children) {
        if (gliding.has(part)) continue
        gliding.add(part)
        const animation = part.animate(
          [
            { transform: `translateY(${from}px)` },
            { transform: "translateY(0)" },
          ],
          // A message that is sent during a glide adds its own to it, so
          // nothing jumps.
          { duration: GLIDE_MS, easing: GLIDE_EASING, composite: "add" }
        )
        animation.currentTime = leader ? leader.currentTime : age
        leader ??= animation
      }
    }
    for (const element of rows) glide(element)
    // What comes below the row during the glide (the answer, the sign that the
    // agent works) comes with it, and not over the text that still moves.
    const content = row.parentElement
    if (!content) return
    const observer = new MutationObserver(() => {
      for (let next: Element | null = row; next; next = next.nextElementSibling)
        if (next.matches(ROWS)) glide(next)
    })
    observer.observe(content, { childList: true, subtree: true })
    setTimeout(() => observer.disconnect(), GLIDE_MS - age)
  })
}
