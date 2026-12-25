import { type FacetSelf, int } from "@earendil-works/pi-roam/v1"
import {
  type Command,
  command,
  SearchIcon,
  SmartToyIcon,
  useCommand,
  useCommandKeys,
} from "@earendil-works/pi-roam/v1/web"
import { useRef } from "react"
import { smith } from "../plugin.ts"

const labels = smith.messages(
  { en: { search: "Search agents", pick: "Open agent by sidebar position" } },
  "rail"
)
const search: Command = {
  id: smith.id("search-agents"),
  title: labels.message("search"),
  icon: SearchIcon,
  keys: [
    { key: "ctrl+s", platform: "mac" },
    { key: "alt+s", platform: "other" },
  ],
}
const pick: Command<number> = {
  id: smith.id("open-agent-by-position"),
  title: labels.message("pick"),
  icon: SmartToyIcon,
  args: int({ min: 1, max: 9 }),
  keys: Array.from({ length: 9 }, (_, i) => ({
    key: `alt+${i + 1}`,
    args: i + 1,
  })),
}

export function registerShortcuts(self: FacetSelf) {
  command(self, search)
  command(self, pick)
  return labels.translations
}

// Use Roam's command dispatcher so overlays, key rebinding and the terminal
// have the same precedence here as for native shortcuts.
export function useRailShortcuts() {
  const input = useRef<HTMLInputElement>(null)
  const key = useCommandKeys(search)
  useCommand(search, () => {
    const field = input.current
    if (!field) return
    const sidebar = field.closest("[data-coding-sidebar][data-collapsed]")
    const focus = () => {
      field.focus()
      field.select()
    }
    // The native phone rail remains mounted while its portal is inert. Use
    // the visible drawer opener, then focus after the modal's initial focus.
    if (field.closest("[data-coding-drawer-kept]:not([data-coding-drawer])")) {
      const openers = Array.from(
        document.querySelectorAll<HTMLButtonElement>("[data-coding-rail-open]")
      ).filter((button) => button.getClientRects().length)
      if (openers.length !== 1) return
      openers[0]!.click()
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (field.closest("[data-coding-drawer]")) focus()
        })
      )
    } else if (sidebar) {
      sidebar
        .querySelector<HTMLButtonElement>("[data-coding-rail-collapse]")
        ?.click()
      requestAnimationFrame(focus)
    } else focus()
  })
  useCommand(pick, (number) => {
    // Use the same links in rendered order, including Pinned but not a
    // filtered-out pin, a folded project's children or an archived session.
    const links = input.current
      ?.closest("[data-coding-rail]")
      ?.querySelectorAll<HTMLAnchorElement>(
        '[data-coding-pinned-item] a[data-coding-row], [data-coding-item-of="session"] a[data-coding-row]'
      )
    if (!links) return
    const row = [...links].filter((link) => link.getClientRects().length > 0)[
      number - 1
    ]
    row?.click()
  })
  return { input, key }
}
