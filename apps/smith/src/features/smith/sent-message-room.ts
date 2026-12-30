import * as React from "react"

import { glideNewRow, sentMessageAge } from "@/features/smith/message-glide"

export function hasRoomForAnswer(
  view: { top: number; bottom: number },
  messageBottom: number
) {
  return view.bottom - messageBottom >= (view.bottom - view.top) / 2
}

export const ConversationLastRowContext = React.createContext<
  React.RefObject<string | null>
>({ current: null })

export function useNewTurn(
  markerRef: React.RefObject<HTMLElement | null>,
  { skip = false, text }: { skip?: boolean; text?: string } = {}
) {
  const lastRowRef = React.useContext(ConversationLastRowContext)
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
    glideNewRow(row, { rises: text !== undefined })
  })
  React.useLayoutEffect(() => place(), [])
  return stays
}
