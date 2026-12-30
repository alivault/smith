const GLIDE_MS = 380
const GLIDE_EASING = "cubic-bezier(0.33, 1, 0.68, 1)"

let sent: { text: string; at: number } | undefined

export function noteSentMessage(text: string, now = performance.now()) {
  sent = { text, at: now }
}

export function sentMessageAge(text: string, now = performance.now()) {
  if (sent?.text !== text) return undefined
  const age = now - sent.at
  return age < GLIDE_MS ? age : undefined
}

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

export function glideNewRow(
  row: HTMLElement,
  { age = 0, rises = true }: { age?: number; rises?: boolean } = {}
) {
  const viewport = row.closest<HTMLElement>("[data-conversation-viewport]")
  if (!viewport || viewport.clientHeight === 0) return
  const before = viewport.scrollTop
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
          { duration: GLIDE_MS, easing: GLIDE_EASING, composite: "add" }
        )
        animation.currentTime = leader ? leader.currentTime : age
        leader ??= animation
      }
    }
    for (const element of rows) glide(element)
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
