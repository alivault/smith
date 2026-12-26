import { usePageSlot } from "@earendil-works/pi-roam/v1/web"
import { useCallback, useState } from "react"
import { PushRow } from "../push/index.tsx"
import { PhoneRows } from "../push/phone.tsx"
import { RowHeading, RowList, SwitchRow } from "../ui/rows.tsx"
import { browser, inApp, sound } from "./slots.ts"
import { chime } from "./sound.ts"

/** The Notifications page of Settings. Opening it never asks for permission. */
export function NotificationSettings() {
  const [app, setApp] = usePageSlot(inApp)
  const [enabled, setEnabled] = usePageSlot(browser)
  const [audible, setAudible] = usePageSlot(sound)
  const [push, setPush] = useState(false)
  const [pending, setPending] = useState(false)
  const [problem, setProblem] = useState("")
  const supported =
    window.isSecureContext &&
    typeof window.Notification?.requestPermission === "function"
  const blocked = supported && Notification.permission === "denied"
  const active = enabled && supported && Notification.permission === "granted"
  // Runs in the switch's own click or key press. Never prompt on mount, when a
  // turn ends, or on a permission change.
  async function toggle(on: boolean) {
    if (!on) return setEnabled(false)
    if (!supported || blocked || pending) return
    setPending(true)
    setProblem("")
    try {
      const granted =
        Notification.permission === "granted" ||
        (await Notification.requestPermission()) === "granted"
      setEnabled(granted)
      if (!granted) setProblem("Permission was not granted.")
    } catch {
      setProblem("Unavailable in this browser.")
    } finally {
      setPending(false)
    }
  }
  const why = push
    ? "Replaced by Web Push on this device."
    : !supported
      ? "Unavailable in this browser."
      : blocked
        ? "Blocked. Allow notifications in your browser's site settings."
        : pending
          ? "Waiting for your answer…"
          : problem || "While Smith is open in the background."
  return (
    <div data-smith-notification-settings="">
      <RowHeading>In this browser</RowHeading>
      <RowList>
        <SwitchRow
          label="In-app"
          description="A short notice when an agent you are not looking at finishes or asks something."
          checked={app}
          onChange={setApp}
        />
        <SwitchRow
          label="Sound"
          description="A short chime when an agent finishes while you are elsewhere."
          checked={audible}
          onChange={(on) => {
            setAudible(on)
            // Hear what was just turned on. The press also allows sound.
            if (on) void chime()
          }}
        />
        <SwitchRow
          label="Browser"
          description={why}
          checked={active}
          disabled={!supported || blocked || pending || push}
          onChange={(on) => void toggle(on)}
        />
        <PushRow
          onChange={useCallback(
            (on: boolean) => {
              setPush(on)
              if (on) setEnabled(false)
            },
            [setEnabled]
          )}
        />
      </RowList>
      <PhoneRows browser={push} />
    </div>
  )
}
