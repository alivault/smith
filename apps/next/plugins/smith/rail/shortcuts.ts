import { type FacetSelf, int } from "@earendil-works/pi-roam/v1"
import {
  type Command,
  command,
  SearchIcon,
  SmartToyIcon,
  useCommand,
} from "@earendil-works/pi-roam/v1/web"
import { useRef } from "react"
import { smith } from "../plugin.ts"

const labels = smith.messages(
  { en: { search: "Search", pick: "Open agent by sidebar position" } },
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
  const rail = useRef<HTMLElement>(null)
  // The one that shows: of the sidebar, open or collapsed, or of a phone.
  useCommand(search, () =>
    [...document.querySelectorAll<HTMLElement>("[data-command-menu-button]")]
      .find((button) => button.getClientRects().length)
      ?.click()
  )
  useCommand(pick, (number) => {
    // Use the same links in rendered order, including Pinned but not a
    // filtered-out pin, a folded project's children or an archived session.
    const links = rail.current?.querySelectorAll<HTMLAnchorElement>(
      '[data-coding-pinned-item] a[data-coding-row], [data-coding-item-of="session"] a[data-coding-row]'
    )
    if (!links) return
    const row = [...links].filter((link) => link.getClientRects().length > 0)[
      number - 1
    ]
    row?.click()
  })
  return rail
}
