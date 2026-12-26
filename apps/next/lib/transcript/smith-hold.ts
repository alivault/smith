// What the reader looks at stays where it is while rows and steps come above
// it. The browser's scroll anchoring should do that. Safari's misses an earlier
// page that arrives inside a run of steps, which here can be many screens high:
// the scroll jumped far up, which was near the start again, so the next page
// came, and so on. lib/steps-patch.mjs puts this file beside Roam's list.
import { Component } from "react"

type Held = { readonly element: HTMLElement; readonly top: number }
export type SmithHoldProps = {
  /** What changes when rows come or go. */
  readonly rows: unknown
  readonly start: number
  /** The scroller and its rows, while the reader has a place in them. */
  readonly reading: () => readonly [HTMLElement, HTMLElement] | undefined
  /** Told before the scroll moves by this much. */
  readonly moves: (by: number) => void
}

/** The first of `elements` (in order down the page) that ends below `y`. */
function firstBelow(elements: ArrayLike<Element>, y: number) {
  let low = 0
  let high = elements.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (elements[middle]!.getBoundingClientRect().bottom <= y) low = middle + 1
    else high = middle
  }
  return low
}

/** A few of the steps and rows in view, from the top. */
function inView(scroller: HTMLElement, box: HTMLElement): readonly Held[] {
  const view = scroller.getBoundingClientRect()
  const held: Held[] = []
  for (const row of box.children as HTMLCollectionOf<HTMLElement>) {
    if (held.length >= 6) break
    // One without a height is hidden: a line of the queue with nothing below it.
    const { top, bottom, height } = row.getBoundingClientRect()
    if (!height || bottom <= view.top) continue
    if (top >= view.bottom) break
    // The edge stays first, whatever comes below it.
    if (row.dataset.rowKey === "edge") continue
    const steps = row.querySelectorAll<HTMLElement>("[data-transcript-step]")
    const parts = steps.length
      ? Array.from(steps).slice(
          firstBelow(steps, view.top),
          firstBelow(steps, view.top) + 4
        )
      : [row]
    for (const element of parts)
      held.push({ element, top: element.getBoundingClientRect().top })
  }
  return held
}

export class SmithHold extends Component<SmithHoldProps> {
  override getSnapshotBeforeUpdate(before: SmithHoldProps) {
    const { rows, start, reading } = this.props
    if (before.rows === rows && before.start === start) return null
    const parts = reading()
    return parts ? inView(...parts) : null
  }
  override componentDidUpdate(
    _props: SmithHoldProps,
    _state: unknown,
    held: readonly Held[] | null
  ) {
    const parts = held && this.props.reading()
    const first = held?.find((each) => each.element.isConnected)
    if (!parts || !first) return
    // Reading it lays the page out, where a browser that holds the place moves.
    const by = first.element.getBoundingClientRect().top - first.top
    if (Math.abs(by) < 1) return
    this.props.moves(by)
    // By an amount, not to a place: Safari goes on with a scroll that runs.
    parts[0].scrollBy({ top: by, behavior: "instant" })
  }
  override render() {
    return null
  }
}
