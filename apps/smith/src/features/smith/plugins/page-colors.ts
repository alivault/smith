import * as React from "react"

import { THEME_COLOR_NAMES } from "@/lib/smith/theme-colors"
import { subscribeCustomThemes } from "@/lib/smith/themes"

export type PageColors = {
  colors: Record<string, string>
  colorMode: "light" | "dark"
}

const NAMES = [
  ...Object.keys(THEME_COLOR_NAMES).filter((name) => !name.includes("code")),
  "card-foreground",
  "hover",
  "primary-foreground",
]

let snapshot: PageColors | undefined
const listeners = new Set<() => void>()
let stop: (() => void) | undefined

function readColors(): PageColors {
  const root = document.documentElement
  const style = getComputedStyle(root)
  return {
    colors: Object.fromEntries(
      NAMES.map((name) => [name, style.getPropertyValue(`--${name}`).trim()])
    ),
    colorMode: style.colorScheme.includes("dark") ? "dark" : "light",
  }
}

function update() {
  const next = readColors()
  if (JSON.stringify(next) === JSON.stringify(snapshot)) return
  snapshot = next
  for (const listener of listeners) listener()
}

function follow() {
  const later = () => requestAnimationFrame(update)
  const observer = new MutationObserver(later)
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "style", "data-theme"],
  })
  const unsubscribe = subscribeCustomThemes(later)
  return () => {
    observer.disconnect()
    unsubscribe()
  }
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    stop = follow()
    update()
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) stop?.()
  }
}

export function usePageColors() {
  return React.useSyncExternalStore(
    subscribe,
    () => (snapshot ??= readColors())
  )
}
