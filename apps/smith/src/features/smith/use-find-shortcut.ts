import * as React from "react"

import { FIND_SHORTCUT } from "@/features/smith/conversation-search"
import { matchesShortcutEvent } from "@/features/smith/keyboard-shortcuts"

function isPaneInUse(paneId: string, target: EventTarget | null) {
  const strip = document.querySelector<HTMLElement>(
    `[data-pane-strip="${CSS.escape(paneId)}"]`
  )
  if (!(target instanceof Element) || target === document.body)
    return strip?.dataset.focused === "true"
  return (
    strip?.contains(target) ||
    target.closest<HTMLElement>("[data-pane-body]")?.dataset.paneBody === paneId
  )
}

export function useFindShortcut(enabled: boolean, onFind: () => void) {
  const placeRef = React.useRef<HTMLDivElement>(null)
  const find = React.useEffectEvent(onFind)
  React.useEffect(() => {
    if (!enabled) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      if (!matchesShortcutEvent(event, FIND_SHORTCUT)) return
      const pane = placeRef.current?.closest<HTMLElement>("[data-pane-body]")
      const paneId = pane?.dataset.paneBody
      if (!paneId || !isPaneInUse(paneId, event.target)) return
      event.preventDefault()
      event.stopPropagation()
      find()
    }
    window.addEventListener("keydown", onKeyDown, true)
    return () => window.removeEventListener("keydown", onKeyDown, true)
  }, [enabled])
  return placeRef
}
