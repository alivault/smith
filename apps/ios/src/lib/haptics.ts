/**
 * `expo-haptics`, but quiet when the user turns haptics off (Settings,
 * Haptics). Import it in place of `expo-haptics`.
 */
import * as Haptics from "expo-haptics"

import { getPrefs } from "./prefs"

export { ImpactFeedbackStyle, NotificationFeedbackType } from "expo-haptics"

export function selectionAsync() {
  return getPrefs().haptics ? Haptics.selectionAsync() : Promise.resolve()
}

export function impactAsync(style?: Haptics.ImpactFeedbackStyle) {
  return getPrefs().haptics ? Haptics.impactAsync(style) : Promise.resolve()
}

export function notificationAsync(type?: Haptics.NotificationFeedbackType) {
  return getPrefs().haptics
    ? Haptics.notificationAsync(type)
    : Promise.resolve()
}
