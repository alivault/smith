import * as React from "react"
import { useTheme } from "next-themes"

import {
  APPLIED_THEME_COLOR_STORAGE_KEY,
  APPLIED_THEME_CSS_STORAGE_KEY,
  APPLIED_THEME_STORAGE_KEY,
  THEME_COLOR_MODE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  appliedThemeClass,
  appliedThemeClassColorMode,
  customThemeFamilyCss,
  normalizeThemeColorMode,
  normalizeThemeFamily,
  readCustomThemes,
  readStoredTheme,
  readStoredThemeColorMode,
  safeLocalStorageSetItem,
  subscribeCustomThemes,
  themeColorScheme,
  themeFamilyFixedMode,
  type ThemeColorMode,
  type ThemeFamily,
} from "@/lib/smith"

type ThemeState = { themeFamily: ThemeFamily; colorMode: ThemeColorMode }

let themeSnapshot: ThemeState | undefined
const themeListeners = new Set<() => void>()

function readThemeState(): ThemeState {
  const themeFamily = readStoredTheme()
  return {
    themeFamily,
    colorMode: themeFamilyFixedMode(themeFamily) ?? readStoredThemeColorMode(),
  }
}

function getThemeSnapshot() {
  themeSnapshot ??= readThemeState()
  return themeSnapshot
}

function setThemeState(next: Partial<ThemeState>) {
  const current = getThemeSnapshot()
  const merged = { ...current, ...next }
  if (
    merged.themeFamily === current.themeFamily &&
    merged.colorMode === current.colorMode
  ) {
    return
  }
  themeSnapshot = merged
  for (const listener of themeListeners) listener()
}

function onStorage(event: StorageEvent) {
  if (
    event.key !== THEME_STORAGE_KEY &&
    event.key !== THEME_COLOR_MODE_STORAGE_KEY
  ) {
    return
  }
  setThemeState(readThemeState())
}

function subscribeTheme(listener: () => void) {
  if (themeListeners.size === 0) window.addEventListener("storage", onStorage)
  themeListeners.add(listener)
  return () => {
    themeListeners.delete(listener)
    if (themeListeners.size === 0) {
      window.removeEventListener("storage", onStorage)
    }
  }
}

export function chooseThemeFamily(value: ThemeFamily) {
  const nextTheme = normalizeThemeFamily(value)
  const fixedMode = themeFamilyFixedMode(nextTheme)
  safeLocalStorageSetItem(THEME_STORAGE_KEY, nextTheme)
  if (fixedMode) {
    safeLocalStorageSetItem(THEME_COLOR_MODE_STORAGE_KEY, fixedMode)
  }
  setThemeState({
    themeFamily: nextTheme,
    ...(fixedMode ? { colorMode: fixedMode } : {}),
  })
}

export function useCustomThemes() {
  return React.useSyncExternalStore(
    subscribeCustomThemes,
    readCustomThemes,
    readCustomThemes
  )
}

export function useSmithTheme() {
  const { setTheme, systemTheme } = useTheme()
  const { themeFamily, colorMode } = React.useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getThemeSnapshot
  )
  const customThemes = useCustomThemes()
  const readAppliedTheme = () =>
    appliedThemeClass(themeFamily, colorMode, systemTheme)
  const appliedTheme = React.useSyncExternalStore(
    subscribeCustomThemes,
    readAppliedTheme,
    readAppliedTheme
  )

  React.useEffect(() => {
    setTheme(appliedTheme)
    const { classList } = document.documentElement
    if (appliedTheme.startsWith("theme-custom-")) classList.add(appliedTheme)
    for (const name of [...classList])
      if (
        /^(shiki-theme|flexoki|theme-custom)-/.test(name) &&
        name !== appliedTheme
      )
        classList.remove(name)
    safeLocalStorageSetItem(APPLIED_THEME_STORAGE_KEY, appliedTheme)
    safeLocalStorageSetItem(
      APPLIED_THEME_CSS_STORAGE_KEY,
      customThemeFamilyCss(themeFamily)
    )

    const appliedThemeMode = appliedThemeClassColorMode(appliedTheme)
    if (appliedThemeMode) {
      document.documentElement.dataset.smithThemeMode = appliedThemeMode
    }
    const frame = window.requestAnimationFrame(() =>
      syncPageColor(appliedTheme)
    )
    return () => window.cancelAnimationFrame(frame)
  }, [appliedTheme, customThemes, setTheme, themeFamily])

  const previewThemeFamily = (
    value: ThemeFamily,
    nextColorMode?: ThemeColorMode
  ) => {
    const nextTheme = normalizeThemeFamily(value)
    const fixedMode = themeFamilyFixedMode(nextTheme)
    setThemeState({
      themeFamily: nextTheme,
      ...(nextColorMode || fixedMode
        ? { colorMode: normalizeThemeColorMode(nextColorMode ?? fixedMode) }
        : {}),
    })
  }

  const setColorMode = (value: ThemeColorMode) => {
    const nextMode = normalizeThemeColorMode(value)
    safeLocalStorageSetItem(THEME_COLOR_MODE_STORAGE_KEY, nextMode)
    setThemeState({ colorMode: nextMode })
  }

  return {
    appliedTheme,
    colorMode,
    previewThemeFamily,
    setColorMode,
    setThemeFamily: chooseThemeFamily,
    systemTheme,
    themeFamily,
  }
}

export function useThemeColorScheme() {
  const { systemTheme } = useTheme()
  const { themeFamily, colorMode } = React.useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getThemeSnapshot
  )
  const readScheme = () =>
    colorMode === "auto" && !themeFamilyFixedMode(themeFamily) && !systemTheme
      ? undefined
      : themeColorScheme(themeFamily, colorMode, systemTheme)
  return React.useSyncExternalStore(
    subscribeCustomThemes,
    readScheme,
    readScheme
  )
}

function syncPageColor(appliedTheme: string) {
  const root = document.documentElement
  root.style.removeProperty("background-color")
  const color = toHexColor(getComputedStyle(document.body).backgroundColor)
  if (!color) return
  if (root.classList.contains(appliedTheme))
    safeLocalStorageSetItem(
      APPLIED_THEME_COLOR_STORAGE_KEY,
      `${appliedTheme} ${color}`
    )
  const tags = document.head.querySelectorAll<HTMLMetaElement>(
    'meta[name="theme-color"]'
  )
  if (tags.length === 1 && tags[0].content === color && !tags[0].media) return
  const tag = document.createElement("meta")
  tag.name = "theme-color"
  tag.content = color
  tags.forEach((old) => old.remove())
  document.head.appendChild(tag)
}

function toHexColor(color: string) {
  if (!color || color === "transparent" || color === "rgba(0, 0, 0, 0)")
    return undefined
  const canvas = document.createElement("canvas")
  canvas.width = 1
  canvas.height = 1
  const context = canvas.getContext("2d")
  if (!context) return color
  context.fillStyle = color
  context.fillRect(0, 0, 1, 1)
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data
  return `#${[red, green, blue].map((value) => value.toString(16).padStart(2, "0")).join("")}`
}
