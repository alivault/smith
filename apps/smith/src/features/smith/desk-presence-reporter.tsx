import * as React from "react"

import { startDeskPresence } from "@/features/smith/desk-presence"
import { isTouchOnlyDevice } from "@/features/smith/keyboard-shortcuts"
import { useIsMobile } from "@/hooks/use-mobile"

/** Reports to the hub whether the user works in this page (desk-presence.ts). */
export function DeskPresenceReporter() {
  const compact = useIsMobile()
  React.useEffect(
    () => startDeskPresence({ desktop: !compact && !isTouchOnlyDevice() }),
    [compact]
  )
  return null
}
