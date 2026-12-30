import { revealTabInStrip } from "@/features/smith/pane-tab"

const ID = "tab-move"

/** Shorter than a pane, on the same curve (`pane-motion.ts`). */
const TIMING = {
  id: ID,
  duration: 220,
  easing: "cubic-bezier(0.32, 0.72, 0, 1)",
} satisfies KeyframeAnimationOptions

/**
 * Slide the tabs of a strip to their new places. `move` changes their order
 * in the page at once. A move during another one starts from what shows. The
 * tab that moves passes above the others, and scrolls into view.
 */
export function slideTabs(strip: HTMLElement, item: string, move: () => void) {
  const leftOf = (tab: Element) => tab.getBoundingClientRect().left
  const before = new Map(
    [...strip.children].map((tab) => [tab, leftOf(tab)] as const)
  )
  move()
  const tabs = [...strip.children] as Array<HTMLElement>
  for (const tab of tabs)
    for (const animation of tab.getAnimations())
      if (animation.id === ID) animation.cancel()
  const distances = tabs.map((tab) => {
    const left = leftOf(tab)
    return (before.get(tab) ?? left) - left
  })
  revealTabInStrip(strip, item)
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return
  tabs.forEach((tab, index) => {
    const distance = distances[index]
    if (Math.abs(distance) < 1) return
    const zIndex = tab.dataset.tabItem === item ? 1 : 0
    tab.animate(
      [
        { transform: `translateX(${distance}px)`, zIndex },
        { transform: "none", zIndex },
      ],
      TIMING
    )
  })
}
