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

try {
  const stored: unknown = JSON.parse(
    safeLocalStorageGetItem(CUSTOM_THEMES_STORAGE_KEY) ?? "[]"
  )
  if (Array.isArray(stored))
    setCustomThemes({ themes: stored as Array<CustomTheme>, broken: [] })
} catch {}

async function loadCustomThemes(tellNew: boolean) {
  const request = ++requested
  let response: ThemesResponse
  try {
    response = await fetchJson<ThemesResponse>(hubUrl("/api/themes"))
  } catch {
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

export function notifyThemesChanged() {
  void loadCustomThemes(true)
}

export function CustomThemesLoader() {
  React.useEffect(() => {
    void loadCustomThemes(false)
  }, [])
  return null
}
