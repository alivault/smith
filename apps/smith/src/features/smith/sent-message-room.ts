import * as React from "react"

import { glideNewRow, sentMessageAge } from "@/features/smith/message-glide"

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

/**
 * The ID of the row that was last before the rows that come in now. Null while
 * the conversation opens.
 */
export const ConversationLastRowContext = React.createContext<
  React.RefObject<string | null>
>({ current: null })

/**
 * Places a turn of the user that comes into an open conversation, and glides
 * it there (`message-glide.ts`). Returns whether it stays where it is. The
 * scroller moves each new row with `scrollAnchor` to the top of the view, so
 * this must be known before it looks at the new rows: a layout effect is early
 * enough. A turn without room below it goes to the top. The view follows the
 * end for a turn that stays, so a long answer stays in view.
 *
 * `text` is that of a message, to know the first one of a new agent. `skip` is
 * for a row that the user did not send just now.
 */
export function useNewTurn(
  markerRef: React.RefObject<HTMLElement | null>,
  { skip = false, text }: { skip?: boolean; text?: string } = {}
) {
  const lastRowRef = React.useContext(ConversationLastRowContext)
  // The effects run again when a hidden shell shows.
  const placedRef = React.useRef(false)
  const [stays, setStays] = React.useState(false)
  const place = React.useEffectEvent(() => {
    if (placedRef.current) return
    placedRef.current = true
    const row = markerRef.current?.closest<HTMLElement>("[data-message-id]")
    const viewport = row?.closest("[data-conversation-viewport]")
    if (!row || !viewport || skip) return
    if (lastRowRef.current === null) {
      const age = text === undefined ? undefined : sentMessageAge(text)
      if (age !== undefined) glideNewRow(row, { age })
      return
    }
    // Older messages that load are above the rows that were there.
    for (
      let next = row.nextElementSibling;
      next;
      next = next.nextElementSibling
    )
      if (
        next instanceof HTMLElement &&
        (next.dataset.scrollAnchor === "true" ||
          next.dataset.messageId === lastRowRef.current)
      )
        return
    const view = viewport.getBoundingClientRect()
    if (hasRoomForAnswer(view, row.getBoundingClientRect().bottom))
      setStays(true)
    // The card of a question was in the view before the answer.
    glideNewRow(row, { rises: text !== undefined })
  })
  React.useLayoutEffect(() => place(), [])
  return stays
}
