import { MeModalRoute } from "@earendil-works/pi-roam/v1/web/chrome"
import { openModalRoute } from "@earendil-works/pi-roam/v1/web/kit"
import { formatPlace, PLACE, type PlacePage } from "./address.ts"

export const NOTIFICATIONS = "notifications"

/** Opens Settings at a place. Without a page it starts at the first one. */
export function openPlaceSettings(page: PlacePage) {
  openModalRoute(MeModalRoute, [PLACE, ...formatPlace(page)])
}
export function openNotificationSettings() {
  openModalRoute(MeModalRoute, [NOTIFICATIONS])
}
