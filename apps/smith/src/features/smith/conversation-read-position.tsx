import * as React from "react"

interface ReadPosition {
  viewport: HTMLElement
  read?: { element: Element; top: number }
}

export class ConversationReadPosition extends React.Component<{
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

  private follow(position: ReadPosition) {
    const pane = this.ref.current?.parentElement
    const end = new AbortController()
    for (const type of ["wheel", "pointerdown", "keydown"])
      window.addEventListener(type, () => end.abort(), {
        capture: true,
        passive: true,
        signal: end.signal,
      })
    const step = () => {
      if (end.signal.aborted) return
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
  const moved = Math.round(offsetOf(read.element, viewport) - read.top)
  if (moved !== 0) viewport.scrollTop += moved
}

function offsetOf(element: Element, viewport: HTMLElement) {
  return (
    element.getBoundingClientRect().top - viewport.getBoundingClientRect().top
  )
}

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
