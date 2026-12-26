import { bool, num, obj, opt } from "@earendil-works/pi-roam/v1"
import { plugin } from "@earendil-works/pi-roam/v1/web"

const web = plugin("alivault.smith")
/** The history below the changes. Unset: open, but not on a phone. */
export const historyShown = web.pageSlot<{ open?: boolean; height?: number }>(
  "history-panel",
  {
    initial: {},
    stored: {
      version: 1,
      schema: obj({ open: opt(bool()), height: opt(num()) }),
    },
  }
)
/** Both columns of a diff beside each other, in every diff Smith shows. */
export const splitDiffs = web.pageSlot<boolean>("commit-split", {
  initial: false,
  stored: { version: 1, schema: bool() },
})

const event = "smith-show-history"
let asked = false
/** Opens it from a shortcut, also in a pane that is only now being made. */
export function showHistory() {
  asked = true
  window.dispatchEvent(new Event(event))
}
export function onShowHistory(show: () => void) {
  const now = () => {
    asked = false
    show()
  }
  if (asked) now()
  window.addEventListener(event, now)
  return () => window.removeEventListener(event, now)
}
