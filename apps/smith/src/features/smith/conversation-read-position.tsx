/**
 * Keeps what the user reads in the conversation at its place when the width of
 * the conversation changes.
 *
 * Chrome does this by itself (scroll anchoring). WebKit forgets its anchor
 * after a style change such as `visibility` on another part of the page, so
 * there the text moved when a pane went away. A class, because only a class
 * can read the page just before React changes it.
 */
import * as React from "react"

interface ReadPosition {
  viewport: HTMLElement
  element: Element
  top: number
}

export class ConversationReadPosition extends React.Component<{
  /** The width of the conversation: another width moves its text. */
  width: number
  className?: string
  children: React.ReactNode
}> {
  private readonly ref = React.createRef<HTMLDivElement>()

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
    if (!position?.element.isConnected) return
    const { viewport, element, top } = position
    // WebKit cuts a fraction off, so the text would move at each change.
    const moved = Math.round(offsetOf(element, viewport) - top)
    if (moved !== 0) viewport.scrollTop += moved
  }

  override render() {
    return (
      <div ref={this.ref} className={this.props.className}>
        {this.props.children}
      </div>
    )
  }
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
  // A conversation at its end follows the end.
  if (
    !viewport ||
    viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 1
  ) {
    return null
  }
  const edge = viewport.getBoundingClientRect().top
  let element: Element | undefined
  let children = viewport.querySelector(
    '[data-slot="message-scroller-content"]'
  )?.children
  while (children?.length) {
    const next = firstBelow(children, edge)
    if (!next) break
    element = next
    if (next.getBoundingClientRect().top >= edge) break
    children = next.children
  }
  return element
    ? { viewport, element, top: offsetOf(element, viewport) }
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
