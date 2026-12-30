/**
 * Keeps what the user reads in the conversation at its place when the width of
 * the conversation changes, also in each frame of an animation of the width
 * (pane-motion.ts). At the end of the conversation, it stays at the end.
 *
 * Chrome does this by itself (scroll anchoring). WebKit forgets its anchor
 * after a style change such as `visibility` on another part of the page, so
 * there the text moved when a pane went away. A class, because only a class
 * can read the page just before React changes it.
 */
import * as React from "react"

interface ReadPosition {
  viewport: HTMLElement
  /** What the user reads; not at the end of the conversation. */
  read?: { element: Element; top: number }
}

export class ConversationReadPosition extends React.Component<{
  /** The width of the conversation: another width moves its text. */
  width: number
  className?: string
  children: React.ReactNode
}> {
  private readonly ref = React.createRef<HTMLDivElement>()
  private stopFollowing: (() => void) | undefined

  override getSnapshotBeforeUpdate(previous: { width: number }) {
    if (previous.width === this.props.width) return null
    return readPosition(
      this.ref.current?.querySelector("[data-conversation-viewport]")
    )
  }

  override componentDidUpdate(
    _props: unknown,
    _state: unknown,
    position: ReadPosition | null
  ) {
    if (!position) return
    if (position.read) keepPosition(position)
    this.stopFollowing?.()
    this.stopFollowing = this.follow(position)
  }

  override componentWillUnmount() {
    this.stopFollowing?.()
  }

  /** Keep the position in each frame while the width changes. */
  private follow(position: ReadPosition) {
    const pane = this.ref.current?.parentElement
    // The user who scrolls meanwhile chooses another position.
    const end = new AbortController()
    for (const type of ["wheel", "pointerdown", "keydown"])
      window.addEventListener(type, () => end.abort(), {
        capture: true,
        passive: true,
        signal: end.signal,
      })
    const step = () => {
      if (end.signal.aborted) return
      // Also in the frame after the last one, which has the final width.
      keepPosition(position)
      if (pane?.getAnimations().length) requestAnimationFrame(step)
      else end.abort()
    }
    requestAnimationFrame(step)
    return () => end.abort()
  }

  override render() {
    return (
      <div ref={this.ref} className={this.props.className}>
        {this.props.children}
      </div>
    )
  }
}

function keepPosition({ viewport, read }: ReadPosition) {
  if (!read) {
    viewport.scrollTop = viewport.scrollHeight
    return
  }
  if (!read.element.isConnected) return
  // WebKit cuts a fraction off, so the text would move at each change.
  const moved = Math.round(offsetOf(read.element, viewport) - read.top)
  if (moved !== 0) viewport.scrollTop += moved
}

function offsetOf(element: Element, viewport: HTMLElement) {
  return (
    element.getBoundingClientRect().top - viewport.getBoundingClientRect().top
  )
}

/** The first element that shows, as deep in the page as possible. */
function readPosition(
  viewport: HTMLElement | null | undefined
): ReadPosition | null {
  if (!viewport) return null
  if (viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 1)
    return { viewport }
  const edge = viewport.getBoundingClientRect().top
  let element: Element | undefined
  let children = viewport.querySelector(
    '[data-slot="message-scroller-content"]'
  )?.children
  while (children?.length) {
    let next = firstBelow(children, edge)
    // A header that sticks does not move with the text: take its content.
    if (next?.matches("[data-trace-header]"))
      next = next.nextElementSibling ?? next
    if (!next) break
    element = next
    if (next.getBoundingClientRect().top >= edge) break
    children = next.children
  }
  return element
    ? { viewport, read: { element, top: offsetOf(element, viewport) } }
    : null
}

/** The first child that ends below `edge`; the children are in page order. */
function firstBelow(children: HTMLCollection, edge: number) {
  let low = 0
  let high = children.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (children[middle].getBoundingClientRect().bottom > edge) high = middle
    else low = middle + 1
  }
  return children[low] as Element | undefined
}
