import type { WorkspaceId } from "@earendil-works/pi-roam/v1"
import { plugin, usePageSlot } from "@earendil-works/pi-roam/v1/web"
import { useCallback, useSyncExternalStore } from "react"
import { smith } from "../plugin.ts"
import styles from "./rail.module.css"

/** As in Smith: a project starts with its latest three, and shows three more. */
export const step = 3

// How many each list shows, until the page loads again.
const counts = plugin(smith.name).pageSlot<Readonly<Record<string, number>>>(
  "shown-agents",
  { initial: {} }
)
export function useShown(root: WorkspaceId) {
  const [shown, set] = usePageSlot(counts, root)
  const show = useCallback(
    (list: string, count: number) =>
      set((all) => ({ ...all, [list]: Math.max(step, count) })),
    [set]
  )
  return [shown, show] as const
}

let held = false
const listeners = new Set<() => void>()
function hold(next: boolean) {
  if (held === next) return
  held = next
  for (const listener of listeners) listener()
}
const onKey = (event: KeyboardEvent) => hold(event.altKey)
const onBlur = () => hold(false)
function subscribe(listener: () => void) {
  if (!listeners.size) {
    addEventListener("keydown", onKey)
    addEventListener("keyup", onKey)
    addEventListener("blur", onBlur)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    removeEventListener("keydown", onKey)
    removeEventListener("keyup", onKey)
    removeEventListener("blur", onBlur)
    held = false
  }
}

/** Below the agents of a project. With Option held, it shows less. */
export function ShowMore({
  count,
  total,
  hidden,
  onShow,
}: {
  count: number
  total: number
  /** Of `total`; those at work show anyway. */
  hidden: number
  onShow: (count: number) => void
}) {
  const alt = useSyncExternalStore(subscribe, () => held)
  const less = alt && Math.min(count, total) > step
  if (!less && hidden <= 0) return null
  return (
    <button
      type="button"
      className={styles.more}
      data-smith-show-more=""
      onClick={() => onShow(less ? step : Math.min(count, total) + step)}
    >
      {less ? "Show less" : `Show ${Math.min(step, hidden)} more`}
    </button>
  )
}
