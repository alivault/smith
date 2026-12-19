/**
 * Presence: tell the hub whether the user works in Smith on this computer
 * now. While a computer is active, the page shows its own notices and the
 * hub sends no push (`server/src/services/presence.ts`, `services/notify.ts`).
 *
 * Active means: a page on a computer (not touch-only, any window width) that
 * is visible, has focus, and got input (pointer, key, wheel, touch) in the
 * last `DESK_IDLE_MS`. The page reports each change, and again every
 * `DESK_HEARTBEAT_MS` while it is active. The hub forgets a report after
 * 75 s, so a closed laptop or a lost network ends it without a last report.
 */
import { hubUrl } from "@/lib/smith/machine"
import { safeLocalStorageGetItem } from "@/lib/smith/storage"

/** Input older than this does not count: the user left the desk. */
export const DESK_IDLE_MS = 10 * 60_000
/** The heartbeat while active; the hub keeps a report for 75 s. */
export const DESK_HEARTBEAT_MS = 30_000
/** A shorter idle time in milliseconds, for tests. */
export const DESK_IDLE_STORAGE_KEY = "smith-desk-idle-ms"

export type DeskState = {
  /** A page on a computer: not a touch-only device. */
  desktop: boolean
  visible: boolean
  focused: boolean
  /** The time of the last user input; 0 for none. */
  lastInputAt: number
  now: number
  idleMs: number
}

/** Whether the user works in this page now. */
export function isDeskActive(state: DeskState) {
  return (
    state.desktop &&
    state.visible &&
    state.focused &&
    state.lastInputAt > 0 &&
    state.now - state.lastInputAt < state.idleMs
  )
}

/** When an active state ends by itself (no more input); undefined if not active. */
export function deskIdleDeadline(state: DeskState) {
  return isDeskActive(state) ? state.lastInputAt + state.idleMs : undefined
}

function idleTime() {
  const value = Number(safeLocalStorageGetItem(DESK_IDLE_STORAGE_KEY))
  return Number.isFinite(value) && value > 0 ? value : DESK_IDLE_MS
}

const INPUT_EVENTS = [
  "pointerdown",
  "pointermove",
  "keydown",
  "wheel",
  "touchstart",
] as const

function report(clientId: string, active: boolean) {
  // keepalive: the last report also leaves when the page closes.
  void fetch(new URL(hubUrl("/api/presence"), window.location.origin), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ clientId, active }),
    keepalive: true,
  }).catch(() => {
    // The hub is offline; the next change or heartbeat tries again.
  })
}

/**
 * Report this page's presence until the returned function runs. `desktop`
 * is false on a touch-only device: such a page never reports active. A
 * narrow window on a computer reports like a wide one.
 */
export function startDeskPresence({ desktop }: { desktop: boolean }) {
  const clientId = crypto.randomUUID()
  const idleMs = idleTime()
  // The page starts with no input: a page that opens by itself (a restart,
  // a reload) does not count until the user does something.
  let lastInputAt = 0
  let active = false
  let deadline: ReturnType<typeof setTimeout> | undefined
  let heartbeat: ReturnType<typeof setInterval> | undefined

  const state = (): DeskState => {
    const now = Date.now()
    const focused = document.hasFocus()
    // Input inside an embedded page (the Browser pane, a Preview) does not
    // reach this window. While such a frame has the focus, the user works
    // in it: count it as input.
    if (focused && document.activeElement instanceof HTMLIFrameElement)
      lastInputAt = now
    return {
      desktop,
      visible: document.visibilityState === "visible",
      focused,
      lastInputAt,
      now,
      idleMs,
    }
  }

  const update = () => {
    const current = state()
    const next = isDeskActive(current)
    clearTimeout(deadline)
    const end = deskIdleDeadline(current)
    if (end !== undefined)
      deadline = setTimeout(update, Math.max(0, end - current.now) + 50)
    if (next === active) return
    active = next
    report(clientId, active)
    clearInterval(heartbeat)
    heartbeat = active
      ? setInterval(() => report(clientId, true), DESK_HEARTBEAT_MS)
      : undefined
  }

  const onInput = () => {
    lastInputAt = Date.now()
    // An active page stays active; its deadline moves at the next check.
    if (!active) update()
  }
  const onLeave = () => {
    if (!active) return
    active = false
    clearInterval(heartbeat)
    clearTimeout(deadline)
    heartbeat = undefined
    report(clientId, false)
  }

  if (desktop) {
    for (const type of INPUT_EVENTS)
      window.addEventListener(type, onInput, { capture: true, passive: true })
    window.addEventListener("focus", update)
    window.addEventListener("blur", update)
    document.addEventListener("visibilitychange", update)
    window.addEventListener("pagehide", onLeave)
    window.addEventListener("pageshow", update)
  }

  return () => {
    if (!desktop) return
    for (const type of INPUT_EVENTS)
      window.removeEventListener(type, onInput, { capture: true })
    window.removeEventListener("focus", update)
    window.removeEventListener("blur", update)
    document.removeEventListener("visibilitychange", update)
    window.removeEventListener("pagehide", onLeave)
    window.removeEventListener("pageshow", update)
    onLeave()
  }
}
