import { bool } from "@earendil-works/pi-roam/v1"
import { plugin } from "@earendil-works/pi-roam/v1/web"

const web = plugin("alivault.smith")
/** Both columns of a diff beside each other, in every diff Smith shows. */
export const splitDiffs = web.pageSlot<boolean>("commit-split", {
  initial: false,
  stored: { version: 1, schema: bool() },
})
