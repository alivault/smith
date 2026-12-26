import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web"
import { Button } from "../ui/button.tsx"
import { RowHeading, RowList, SwitchRow, ValueRow } from "../ui/rows.tsx"
import { useEffect, useState } from "react"
import { Push } from "./contract.ts"

type Preferences = {
  configured: boolean
  ntfyEnabled: boolean
  silencePhoneAtComputer: boolean
  turnDone: boolean
  needsInput: boolean
}
type Setting = Exclude<keyof Preferences, "configured">
type Channel = "browser" | "ntfy"

// Independent of PushManager: quiet hours and configured ntfy are also
// useful on a desktop that has never opted in to Web Push.
export function PhoneRows({ browser }: { browser: boolean }) {
  const hold = useHeld(Push, {}, [] as const)
  const held = hold.kind === "ready" ? hold.held : undefined
  const { overlap, run, pending } = useAction(held)
  const [phone, setPhone] = useState<Preferences>()
  const [notice, setNotice] = useState<{ item: string; text: string }>()
  useEffect(() => {
    setPhone(undefined)
    setNotice(undefined)
    if (!held) return
    let stale = false
    void overlap((ctx) => held.plain.phone({}, ctx)).then((result) => {
      if (!stale && result.kind === "done") setPhone(result.value)
    })
    return () => {
      stale = true
    }
  }, [held, overlap])
  if (!held || !phone) return null
  async function toggle(setting: Setting) {
    if (!held || !phone || pending) return
    setNotice(undefined)
    const result = await run((ctx) =>
      held.plain.setPhone({ setting, value: !phone[setting] }, ctx)
    )
    if (result.kind === "done") setPhone(result.value)
    else setNotice({ item: setting, text: "Could not update. Try again." })
  }
  async function send(channel: Channel) {
    if (!held || pending) return
    const to =
      channel === "browser"
        ? "this browser only"
        : "everyone subscribed to the configured ntfy topic"
    if (
      !window.confirm(
        `Send “This is a Smith test notification.” to ${to}? This ignores quiet time.`
      )
    )
      return
    setNotice({ item: channel, text: "Sending…" })
    const result = await run((ctx) =>
      held.plain.testPhone({ channel, confirmed: true }, ctx)
    )
    setNotice({
      item: channel,
      text:
        result.kind === "done" && result.value.accepted
          ? "Accepted by the service."
          : "Not sent. Check the server's settings.",
    })
  }
  function hint(item: string, fallback: string) {
    return notice?.item === item ? notice.text : fallback
  }
  // Only a real press sends. The confirmation names who receives it.
  const test = (channel: Channel, label: string) => (
    <ValueRow
      label={label}
      description={hint(
        channel,
        "Sends one generic message after you confirm."
      )}
      control={
        <Button
          size="sm"
          variant="outline"
          disabled={pending}
          className="pointer-coarse:h-10"
          onClick={(event) => {
            if (event.isTrusted && !document.hidden) void send(channel)
          }}
        >
          Send test…
        </Button>
      }
    />
  )
  return (
    <>
      <RowHeading>On your phone</RowHeading>
      <RowList>
        {browser && test("browser", "Test Web Push")}
        <SwitchRow
          label="When an agent finishes"
          description={hint(
            "turnDone",
            "Also when it stops with an error. Not while its own timer or job brings it back."
          )}
          checked={phone.turnDone}
          disabled={pending}
          onChange={() => void toggle("turnDone")}
        />
        <SwitchRow
          label="When an agent asks a question"
          description={hint("needsInput", "It waits until you answer.")}
          checked={phone.needsInput}
          disabled={pending}
          onChange={() => void toggle("needsInput")}
        />
        <SwitchRow
          label="ntfy"
          description={hint(
            "ntfyEnabled",
            phone.configured
              ? "Sends to the topic configured on the server, without names."
              : "No topic is configured on the server."
          )}
          checked={phone.ntfyEnabled}
          disabled={!phone.configured || pending}
          onChange={() => void toggle("ntfyEnabled")}
        />
        {phone.ntfyEnabled && test("ntfy", "Test ntfy")}
        <SwitchRow
          label="Silence while you're at your computer"
          description={hint(
            "silencePhoneAtComputer",
            "No phone notifications for 10 minutes after you use Smith here."
          )}
          checked={phone.silencePhoneAtComputer}
          disabled={pending}
          onChange={() => void toggle("silencePhoneAtComputer")}
        />
      </RowList>
    </>
  )
}
