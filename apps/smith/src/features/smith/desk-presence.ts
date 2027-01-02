import { hubUrl } from "@/lib/smith/machine"

export const DESK_IDLE_MS = 10 * 60_000
export const DESK_HEARTBEAT_MS = 30_000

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
    void fetch(new URL(hubUrl("/api/presence"), window.location.origin), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId, active: true, inputAgeMs }),
      keepalive: true,
    }).catch(() => {})
    heartbeat ??= setInterval(report, DESK_HEARTBEAT_MS)
  }
  const onInput = (event: Event) => {
    if (
      !event.isTrusted ||
      (event.type === "pointermove" && !document.hasFocus())
    )
      return
    const now = Date.now()
    const resumed = now - lastInputAt >= DESK_HEARTBEAT_MS
    lastInputAt = now
    if (resumed || heartbeat === undefined) report()
  }
  const onBlur = () => {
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
