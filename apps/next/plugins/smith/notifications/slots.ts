import { bool } from "@earendil-works/pi-roam/v1"
import { plugin } from "@earendil-works/pi-roam/v1/web"
import { smith } from "../plugin.ts"

const web = plugin(smith.name)
export const inApp = web.pageSlot<boolean>("in-app-notifications", {
  initial: true,
  stored: { version: 1, schema: bool() },
})
export const browser = web.pageSlot<boolean>("browser-notifications", {
  initial: false,
  stored: { version: 1, schema: bool() },
})
/** A chime when an agent finishes while Smith is not in front. */
export const sound = web.pageSlot<boolean>("completion-sound", {
  initial: true,
  stored: { version: 1, schema: bool() },
})
