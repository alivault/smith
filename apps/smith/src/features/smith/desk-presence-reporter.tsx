import * as React from "react"

import { startDeskPresence } from "@/features/smith/desk-presence"
import { isTouchOnlyDevice } from "@/features/smith/keyboard-shortcuts"

/** Reports to the hub whether the user works in this page (desk-presence.ts). */
export function DeskPresenceReporter() {
  React.useEffect(
    () => startDeskPresence({ desktop: !isTouchOnlyDevice() }),
    []
  )
  return null
}
