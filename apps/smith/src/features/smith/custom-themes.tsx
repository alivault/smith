/**
 * The user's own themes. They are files on the hub
 * (`server/src/services/themes.ts`); this keeps their list for the page and
 * their colors as one style element. The last list is also in the browser's
 * storage, so a theme of the user is there before the hub answers.
 */
import * as React from "react"

import { chooseThemeFamily } from "@/features/smith/use-smith-theme"
import { fetchJson } from "@/features/smith/app-shell-utils"
import { hubUrl } from "@/lib/smith/machine"
import {
  CUSTOM_THEMES_STORAGE_KEY,
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
} from "@/lib/smith/storage"
import type { CustomTheme } from "@/lib/smith/theme-colors"
import {
  customThemeFamily,
  readCustomThemes,
  setCustomThemes,
  type BrokenThemeFile,
} from "@/lib/smith/themes"
import { toast } from "@/lib/smith/toast"

type ThemesResponse = {
  ok: boolean
  themes?: Array<CustomTheme>
  broken?: Array<BrokenThemeFile>
}

let requested = 0

// Before the first render reads the theme of this browser.
try {
  const stored: unknown = JSON.parse(
    safeLocalStorageGetItem(CUSTOM_THEMES_STORAGE_KEY) ?? "[]"
  )
  if (Array.isArray(stored))
    setCustomThemes({ themes: stored as Array<CustomTheme>, broken: [] })
} catch {
  // Not readable: the hub sends the list.
}

/** Load the list again. With `tellNew`, a new theme gets a toast. */
async function loadCustomThemes(tellNew: boolean) {
  const request = ++requested
  let response: ThemesResponse
  try {
    response = await fetchJson<ThemesResponse>(hubUrl("/api/themes"))
  } catch {
    // The stored list stays; the next event or visit tries again.
    return
  }
  if (request !== requested || !response.ok || !response.themes) return
  const known = new Set(readCustomThemes().themes.map((theme) => theme.id))
  setCustomThemes({ themes: response.themes, broken: response.broken ?? [] })
  safeLocalStorageSetItem(
    CUSTOM_THEMES_STORAGE_KEY,
    JSON.stringify(response.themes)
  )
  if (!tellNew || document.visibilityState !== "visible") return
  const added = response.themes.filter((theme) => !known.has(theme.id))
  // Many files at once are a copied folder, not one new theme to try.
  if (added.length !== 1) return
  const [theme] = added
  toast(`New theme: ${theme!.name}`, {
    id: `new-theme-${theme!.id}`,
    action: {
      label: "Use",
      onClick: () => chooseThemeFamily(customThemeFamily(theme!.id)),
    },
  })
}

/** The hub sent `themes` (`machine-store.ts`). */
export function notifyThemesChanged() {
  void loadCustomThemes(true)
}

/** Loads the user's themes, one time for the page. */
export function CustomThemesLoader() {
  React.useEffect(() => {
    void loadCustomThemes(false)
  }, [])
  return null
}
