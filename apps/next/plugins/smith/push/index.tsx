import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web"
import { SwitchRow } from "../ui/rows.tsx"
import { useEffect, useState } from "react"
import { Push } from "./contract.ts"

function applicationKey(key: string) {
  return Uint8Array.from(
    atob(key.replaceAll("-", "+").replaceAll("_", "/")),
    (c) => c.charCodeAt(0)
  )
}
function matches(sub: PushSubscription, key: string) {
  const actual = sub.options.applicationServerKey
  if (!actual || !key) return false
  const bytes = new Uint8Array(actual)
  const expected = applicationKey(key)
  return (
    bytes.length === expected.length &&
    bytes.every((byte, i) => byte === expected[i])
  )
}

type State = {
  registered: boolean
  enabled: boolean
  manager?: PushManager
  publicKey: string
}
export function PushRow({ onChange }: { onChange: (on: boolean) => void }) {
  const hold = useHeld(Push, {}, [] as const)
  const held = hold.kind === "ready" ? hold.held : undefined
  const { run, overlap, pending } = useAction(held)
  const supported =
    window.isSecureContext &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    typeof window.Notification?.requestPermission === "function"
  const [state, setState] = useState<State>()
  const [problem, setProblem] = useState("")
  useEffect(() => {
    setState(undefined)
    setProblem("")
    if (!supported || !held) return
    let stale = false
    void overlap(async (ctx) => {
      const reg = await navigator.serviceWorker.getRegistration("/")
      const manager =
        reg?.active?.scriptURL === new URL("/sw.js", location.origin).href
          ? reg.pushManager
          : undefined
      // A fresh origin has no subscription. On WebKit, probing the system
      // push service before permission can stall the entire page. An explicit
      // opt-in still rechecks the actual subscription after permission; keep
      // the existing stale-binding removal path for revoked subscriptions.
      const sub =
        Notification.permission === "granted"
          ? await manager?.getSubscription()
          : null
      const status = await held.plain.status(
        { endpoint: sub?.endpoint ?? "" },
        ctx
      )
      return {
        ...status,
        manager,
        enabled: !!sub && status.enabled && matches(sub, status.publicKey),
      }
    }).then((result) => {
      if (stale) return
      if (result.kind === "done") setState(result.value)
      else setProblem("Owner browser sign-in required")
    })
    return () => {
      stale = true
    }
  }, [supported, held, overlap])
  const blocked = supported && Notification.permission === "denied"
  useEffect(
    () => onChange(state?.enabled === true && !blocked),
    [onChange, state?.enabled, blocked]
  )
  const disabled =
    !state ||
    pending ||
    !held ||
    (!state.registered && (!state.manager || blocked))
  async function toggle() {
    if (disabled || !held || !state) return
    setProblem("")
    if (state.registered) {
      // Remove only this sign-in's binding. The origin-wide PushSubscription
      // may already belong to another tab/sign-in; don't invalidate its keys.
      const result = await run((ctx) => held.plain.disable({}, ctx))
      if (result.kind === "done")
        setState({ ...state, registered: false, enabled: false })
      else setProblem("Could not turn off. Try again.")
      return
    }
    const manager = state.manager
    if (!manager) return
    // Request permission directly from the gesture, never on mount. VAPID
    // keys are only created after an owner opts in and permission is granted.
    const result = await run(async (ctx) => {
      if (
        Notification.permission !== "granted" &&
        (await Notification.requestPermission()) !== "granted"
      )
        return "Permission was not granted."
      const { publicKey } = await held.plain.prepare({}, ctx)
      const existing = await manager.getSubscription()
      if (existing && !matches(existing, publicKey))
        return "Reset this site's push permission first."
      const sub =
        existing ??
        (await manager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: applicationKey(publicKey),
        }))
      const keys = sub.toJSON().keys
      if (!keys?.auth || !keys.p256dh) return "This browser gave no push keys."
      await held.plain.enable(
        {
          endpoint: sub.endpoint,
          p256dh: keys.p256dh,
          auth: keys.auth,
          publicKey,
        },
        ctx
      )
      return ""
    })
    if (result.kind !== "done") setProblem("Could not turn on. Try again.")
    else if (result.value) setProblem(result.value)
    else setState({ ...state, registered: true, enabled: true })
  }
  function hint() {
    if (!supported)
      return "Unavailable here. On iPhone, add Smith to your Home Screen first."
    if (!held)
      return hold.kind === "loading"
        ? "Checking…"
        : "Only the owner can use it."
    if (pending) return "Updating…"
    if (problem) return problem
    if (!state) return "Checking…"
    if (state.registered && (!state.enabled || blocked))
      return "This subscription is stale. Turn it off to remove it."
    if (blocked) return "Blocked. Allow it in your browser's site settings."
    return state.manager
      ? "Names the agent and opens it. Also when Smith is closed."
      : "Reload this page to finish setup."
  }
  return (
    <SwitchRow
      label="Web Push on this device"
      description={hint()}
      checked={state?.registered === true}
      disabled={disabled}
      data={{ "data-smith-web-push": "" }}
      onChange={() =>
        void toggle().catch(() => setProblem("Unavailable in this browser."))
      }
    />
  )
}
