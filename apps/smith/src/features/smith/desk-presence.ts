/** Report recent desktop input, not tab focus. The hub keeps the quiet period
 * even when the browser suspends or closes this page. */
import { hubUrl } from "@/lib/smith/machine"

export const DESK_IDLE_MS = 10 * 60_000
export const DESK_HEARTBEAT_MS = 30_000

/** Send elapsed time so the computer and hub need not agree on wall time. */
export function recentInputAge(lastInputAt: number, now: number) {
  const age = Math.max(0, now - lastInputAt)
  return lastInputAt > 0 && age < DESK_IDLE_MS ? age : undefined
}

const INPUT_EVENTS = [
  "pointerdown",
  "pointermove",
  "keydown",
  "wheel",
  "touchstart",
] as const

export function startDeskPresence({ desktop }: { desktop: boolean }) {
  if (!desktop) return () => {}
  const clientId = crypto.randomUUID()
  let lastInputAt = 0
  let heartbeat: ReturnType<typeof setInterval> | undefined
  const stop = () => {
    clearInterval(heartbeat)
    heartbeat = undefined
  }
  const report = () => {
    const inputAgeMs = recentInputAge(lastInputAt, Date.now())
    if (inputAgeMs === undefined) {
      stop()
      return
    }
    // A heartbeat restores state after a hub restart but never renews the
    // quiet period without new input. Flush the latest input on page exit.
    void fetch(new URL(hubUrl("/api/presence"), window.location.origin), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId, active: true, inputAgeMs }),
      keepalive: true,
    }).catch(() => {
      /* Retry on the next heartbeat. */
    })
    heartbeat ??= setInterval(report, DESK_HEARTBEAT_MS)
  }
  const onInput = (event: Event) => {
    // Ignore synthetic scroll events and pointer movement over a background window.
    if (
      !event.isTrusted ||
      (event.type === "pointermove" && !document.hasFocus())
    )
      return
    const now = Date.now()
    // Report the first input after a pause immediately, even if the old
    // quiet period would expire before the next heartbeat.
    const resumed = now - lastInputAt >= DESK_HEARTBEAT_MS
    lastInputAt = now
    if (resumed || heartbeat === undefined) report()
  }
  const onBlur = () => {
    // Input inside a cross-origin preview does not bubble. Count entry into
    // the frame, not every minute it stays focused on an unattended desk.
    if (
      document.hasFocus() &&
      document.activeElement instanceof HTMLIFrameElement
    )
      lastInputAt = Date.now()
    report()
  }
  const leave = () => {
    report()
    stop()
  }
  for (const type of INPUT_EVENTS)
    window.addEventListener(type, onInput, { capture: true, passive: true })
  window.addEventListener("blur", onBlur)
  window.addEventListener("pagehide", leave)
  window.addEventListener("pageshow", report)
  document.addEventListener("visibilitychange", report)
  return () => {
    for (const type of INPUT_EVENTS)
      window.removeEventListener(type, onInput, { capture: true })
    window.removeEventListener("blur", onBlur)
    window.removeEventListener("pagehide", leave)
    window.removeEventListener("pageshow", report)
    document.removeEventListener("visibilitychange", report)
    leave()
  }
}
