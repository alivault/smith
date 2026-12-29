import * as React from "react"

/**
 * Whether a new message can stay where it is: half of the view is free below
 * it for the answer.
 */
export function hasRoomForAnswer(
  view: { top: number; bottom: number },
  messageBottom: number
) {
  return view.bottom - messageBottom >= (view.bottom - view.top) / 2
}

/** False while the conversation opens, true when its first rows are there. */
export const ConversationOpenedContext = React.createContext<
  React.RefObject<boolean>
>({ current: false })

/**
 * Whether a message that came into an open conversation stays where it is. The
 * scroller moves each new row with `scrollAnchor` to the top of the view, so
 * this must be known before it looks at the new rows: a layout effect is early
 * enough. A message without room below it goes to the top. The view follows
 * the end for a message that stays, so a long answer stays in view.
 */
export function useStaysInPlace(
  markerRef: React.RefObject<HTMLElement | null>
) {
  const openedRef = React.useContext(ConversationOpenedContext)
  const [stays, setStays] = React.useState(false)
  React.useLayoutEffect(() => {
    const row = markerRef.current?.closest<HTMLElement>("[data-message-id]")
    const viewport = row?.closest("[data-conversation-viewport]")
    if (!openedRef.current || !row || !viewport) return
    // Older messages that load are above other messages of the user.
    for (
      let next = row.nextElementSibling;
      next;
      next = next.nextElementSibling
    )
      if (next instanceof HTMLElement && next.dataset.scrollAnchor === "true")
        return
    const view = viewport.getBoundingClientRect()
    if (hasRoomForAnswer(view, row.getBoundingClientRect().bottom))
      setStays(true)
  }, [markerRef, openedRef])
  return stays
}
