// History above the drawn rows comes a page at a time, while the list stands at
// its top. Its top edge says how far it is: "start" only once the first message
// is drawn.
const edge = (viewport: HTMLElement) =>
  viewport.querySelector<HTMLElement>("[data-transcript-edge]")
export const hasEarlier = (viewport: HTMLElement) => {
  const value = edge(viewport)?.dataset.transcriptEdge
  return value !== undefined && value !== "start"
}

/** Moves to the top of what is drawn, on either kind of scroller. */
export function toTop(viewport: HTMLElement) {
  viewport.scrollBy({ top: -viewport.scrollHeight, behavior: "instant" })
}

const patience = 15_000
/**
 * Draws earlier rows until `found` answers or the conversation starts. The
 * reader's own scroll, press or key ends it, and so does a failed load, which
 * the edge says with its own Retry. Answers whether it went to its end.
 */
export async function seek(
  viewport: HTMLElement,
  found: () => boolean,
  signal: AbortSignal
): Promise<boolean> {
  const own = new AbortController()
  const stop = (event: Event) => {
    // A key that is still held asked for this.
    if (!(event instanceof KeyboardEvent && event.repeat)) own.abort()
  }
  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"])
    window.addEventListener(type, stop, {
      capture: true,
      passive: true,
      signal: own.signal,
    })
  signal.addEventListener("abort", stop, { once: true, signal: own.signal })
  try {
    let moved = performance.now()
    let asked: Element | null = null
    let height = viewport.scrollHeight
    while (!own.signal.aborted && !signal.aborted && viewport.isConnected) {
      if (found()) return true
      if (!hasEarlier(viewport)) return true
      if (edge(viewport)?.dataset.transcriptEdge === "failed") return false
      if (viewport.scrollHeight !== height) {
        height = viewport.scrollHeight
        moved = performance.now()
      }
      if (performance.now() - moved > patience) return false
      toTop(viewport)
      // A link to one message loads what is before it only when asked.
      const load = viewport.querySelector<HTMLElement>(
        "[data-transcript-load-earlier]"
      )
      if (load && load !== asked) load.click()
      asked = load
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
    }
    return false
  } finally {
    own.abort()
  }
}
