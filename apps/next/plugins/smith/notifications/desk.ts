import { useAction, useHeld } from "@earendil-works/pi-roam/v1/web"
import { useEffect } from "react"
import { Desk } from "./sessions.ts"

// An open or focused tab isn't evidence that the owner is at the desk. Record
// trusted input on a desktop and coalesce it to at most one call per 30s.
export function useDeskPresence() {
  const hold = useHeld(Desk, {}, [] as const)
  const held = hold.kind === "ready" ? hold.held : undefined
  const { overlap } = useAction(held)
  useEffect(() => {
    if (!held || !matchMedia("(pointer: fine)").matches) return
    let last = -Infinity
    let pending: ReturnType<typeof setTimeout> | undefined
    let at = 0
    function report() {
      pending = undefined
      last = performance.now()
      const age = Math.floor(last - at)
      if (held && age < 600000)
        void overlap((ctx) => held.plain.input({ age }, ctx))
    }
    function input(e: Event) {
      if (!e.isTrusted || document.hidden) return
      at = performance.now()
      if (pending !== undefined) return
      if (at - last >= 30000) report()
      else pending = setTimeout(report, 30000 - (at - last))
    }
    const types = ["keydown", "pointerdown", "wheel"]
    for (const type of types)
      window.addEventListener(type, input, { capture: true, passive: true })
    return () => {
      clearTimeout(pending)
      for (const type of types) window.removeEventListener(type, input, true)
    }
  }, [held, overlap])
}
