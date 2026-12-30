import * as React from "react"

import { startDeskPresence } from "@/features/smith/desk-presence"
import { isTouchOnlyDevice } from "@/features/smith/keyboard-shortcuts"

export function DeskPresenceReporter() {
  React.useEffect(
    () => startDeskPresence({ desktop: !isTouchOnlyDevice() }),
    []
  )
  return null
}
