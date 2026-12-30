import {
  customThemeClass,
  customThemeCss,
  type CustomTheme,
} from "./theme-colors.ts"

export const THEME_COLOR_MODES = ["auto", "light", "dark"] as const

export const SMITH_CODE_SHIKI_THEME = "smith-code"
export const SMITH_DIFF_SHIKI_THEMES = {
  light: "smith-diff-light",
  dark: "smith-diff-dark",
} as const

export const SMITH_SHIKI_VARIABLE_DEFAULTS = {
  foreground: "var(--code-fg)",
  background: "var(--background)",
  "token-comment": "var(--code-comment)",
  "token-constant": "var(--code-number)",
  "token-keyword": "var(--code-keyword)",
  "token-parameter": "var(--code-variable)",
  "token-function": "var(--code-title)",
  "token-string": "var(--code-string)",
  "token-string-expression": "var(--code-string)",
  "token-punctuation": "var(--code-meta)",
  "token-link": "var(--code-title)",
  "token-inserted": "var(--success)",
  "token-deleted": "var(--danger)",
  "token-changed": "var(--warning)",
  "ansi-black": "var(--background)",
  "ansi-red": "var(--danger)",
  "ansi-green": "var(--success)",
  "ansi-yellow": "var(--warning)",
  "ansi-blue": "var(--primary-text)",
  "ansi-magenta": "var(--code-keyword)",
  "ansi-cyan": "var(--code-meta)",
  "ansi-white": "var(--foreground)",
  "ansi-bright-black": "var(--muted-foreground)",
  "ansi-bright-red": "var(--danger)",
  "ansi-bright-green": "var(--success)",
  "ansi-bright-yellow": "var(--warning)",
  "ansi-bright-blue": "var(--primary-text)",
  "ansi-bright-magenta": "var(--code-keyword)",
  "ansi-bright-cyan": "var(--code-meta)",
  "ansi-bright-white": "var(--foreground)",
} as const satisfies Record<string, string>

export type ThemeColorMode = (typeof THEME_COLOR_MODES)[number]
export type ResolvedThemeMode = Exclude<ThemeColorMode, "auto">

type ThemeDefinitionConfig = {
  id: string
  label: string
  description: string
  keywords: ReadonlyArray<string>
  classes: Record<ResolvedThemeMode, string>
  mode?: ResolvedThemeMode
}

export const THEME_DEFINITIONS = [
  {
    id: "default",
    label: "Default",
    description: "Clean black and white.",
    keywords: ["smith", "default"],
    classes: { light: "light", dark: "dark" },
  },
  {
    id: "flexoki",
    label: "Flexoki",
    description: "Warm paper and ink.",
    keywords: ["warm", "paper", "inky"],
    classes: { light: "theme-flexoki-light", dark: "theme-flexoki-dark" },
  },
  {
    id: "catppuccin",
    label: "Catppuccin",
    description: "Soft pastels.",
    keywords: ["latte", "mocha", "pastel"],
    classes: { light: "theme-catppuccin-light", dark: "theme-catppuccin-dark" },
  },
  {
    id: "rose-pine",
    label: "Rosé Pine",
    description: "Muted purple and rose.",
    keywords: ["rose pine", "dawn", "purple"],
    classes: { light: "theme-rose-pine-light", dark: "theme-rose-pine-dark" },
  },
  {
    id: "gruvbox",
    label: "Gruvbox",
    description: "Retro and warm.",
    keywords: ["retro", "warm"],
    classes: { light: "theme-gruvbox-light", dark: "theme-gruvbox-dark" },
  },
  {
    id: "everforest",
    label: "Everforest",
    description: "Calm green.",
    keywords: ["green", "forest"],
    classes: { light: "theme-everforest-light", dark: "theme-everforest-dark" },
  },
  {
    id: "tokyo-night",
    label: "Tokyo Night",
    description: "Cool blue city lights.",
    keywords: ["blue", "day"],
    classes: {
      light: "theme-tokyo-night-light",
      dark: "theme-tokyo-night-dark",
    },
  },
  // These have no light version.
  {
    id: "kanagawa",
    label: "Kanagawa",
    description: "Japanese ink and waves.",
    keywords: ["wave", "ink"],
    classes: { light: "theme-kanagawa-dark", dark: "theme-kanagawa-dark" },
    mode: "dark",
  },
  {
    id: "vesper",
    label: "Vesper",
    description: "Near black with orange and mint.",
    keywords: ["orange", "mint"],
    classes: { light: "theme-vesper-dark", dark: "theme-vesper-dark" },
    mode: "dark",
  },
  {
    id: "dracula",
    label: "Dracula",
    description: "Vivid purple, pink and green.",
    keywords: ["purple", "pink"],
    classes: { light: "theme-dracula-dark", dark: "theme-dracula-dark" },
    mode: "dark",
  },
  {
    id: "nord",
    label: "Nord",
    description: "Arctic blue gray.",
    keywords: ["blue", "arctic"],
    classes: { light: "theme-nord-dark", dark: "theme-nord-dark" },
    mode: "dark",
  },
  {
    id: "one",
    label: "One Dark",
    description: "The classic of the Atom editor.",
    keywords: ["atom", "one dark"],
    classes: { light: "theme-one-dark", dark: "theme-one-dark" },
    mode: "dark",
  },
] as const satisfies ReadonlyArray<ThemeDefinitionConfig>

type ThemeDefinition = ThemeDefinitionConfig

type SmithThemeFamily = (typeof THEME_DEFINITIONS)[number]["id"]
/** A theme of the user: a file on the hub, see `theme-colors.ts`. */
type CustomThemeFamily = `custom:${string}`
export type ThemeFamily = SmithThemeFamily | CustomThemeFamily

export type BrokenThemeFile = { file: string; error: string }
type CustomThemes = {
  themes: ReadonlyArray<CustomTheme>
  /** Files that are not a theme, and why. */
  broken: ReadonlyArray<BrokenThemeFile>
}

const CUSTOM_PREFIX = "custom:"

export function customThemeFamily(id: string): CustomThemeFamily {
  return `${CUSTOM_PREFIX}${id}`
}

function isCustomThemeFamily(value: string): value is CustomThemeFamily {
  return /^custom:[a-z0-9-]{1,40}$/.test(value)
}

let customThemes: CustomThemes = { themes: [], broken: [] }
let customDefinitions: ReadonlyArray<ThemeDefinition> = []
const customListeners = new Set<() => void>()

/** The user's own themes (`features/smith/custom-themes.tsx` loads them). */
export function readCustomThemes() {
  return customThemes
}

export function subscribeCustomThemes(listener: () => void) {
  customListeners.add(listener)
  return () => {
    customListeners.delete(listener)
  }
}

export function setCustomThemes(next: CustomThemes) {
  if (JSON.stringify(next) === JSON.stringify(customThemes)) return
  customThemes = next
  customDefinitions = next.themes.map((theme) => {
    const mode =
      theme.light && theme.dark ? undefined : theme.dark ? "dark" : "light"
    return {
      id: customThemeFamily(theme.id),
      label: theme.name,
      description: theme.description ?? "Your own theme.",
      keywords: ["custom", "own", theme.id],
      classes: {
        light: customThemeClass(theme.id, mode ?? "light"),
        dark: customThemeClass(theme.id, mode ?? "dark"),
      },
      ...(mode ? { mode } : {}),
    }
  })
  if (typeof document !== "undefined") {
    const id = "smith-custom-themes"
    let style = document.getElementById(id)
    if (!style) {
      style = document.createElement("style")
      style.id = id
      document.head.append(style)
    }
    style.textContent = next.themes.map(customThemeCss).join("\n")
  }
  for (const listener of customListeners) listener()
}

/** The CSS of a theme of the user, for the script in index.html. */
export function customThemeFamilyCss(family: ThemeFamily) {
  const theme = customThemes.themes.find(
    ({ id }) => customThemeFamily(id) === family
  )
  return theme ? customThemeCss(theme) : ""
}

export const THEME_FAMILIES = THEME_DEFINITIONS.map(
  (theme) => theme.id
) as ReadonlyArray<SmithThemeFamily>

export const APPLIED_THEME_CLASSES = Array.from(
  new Set(
    THEME_DEFINITIONS.flatMap((theme) => [
      theme.classes.light,
      theme.classes.dark,
    ])
  )
) as Array<string>

function isThemeFamily(value: string): value is ThemeFamily {
  return (
    THEME_FAMILIES.includes(value as SmithThemeFamily) ||
    isCustomThemeFamily(value)
  )
}

function getThemeDefinition(theme: ThemeFamily): ThemeDefinition {
  return (
    THEME_DEFINITIONS.find((definition) => definition.id === theme) ??
    // A theme of the user that is gone shows as Default.
    customDefinitions.find((definition) => definition.id === theme) ??
    THEME_DEFINITIONS[0]
  )
}

function themeDefinitionMode(
  definition: ThemeDefinition
): ResolvedThemeMode | undefined {
  return definition.mode
}

export function themeFamilyFixedMode(
  theme: ThemeFamily
): ResolvedThemeMode | undefined {
  return themeDefinitionMode(getThemeDefinition(normalizeThemeFamily(theme)))
}

function themeDefinitionSelectorModes(
  definition: ThemeDefinition
): ReadonlyArray<ThemeColorMode> {
  const fixedMode = themeDefinitionMode(definition)

  return fixedMode ? [fixedMode] : THEME_COLOR_MODES
}

export function themeFamilySupportsColorMode(
  theme: ThemeFamily,
  mode: ThemeColorMode
) {
  return themeDefinitionSelectorModes(
    getThemeDefinition(normalizeThemeFamily(theme))
  ).includes(mode)
}

export function appliedThemeClassColorMode(
  themeClass: unknown
): ResolvedThemeMode | undefined {
  const normalized = typeof themeClass === "string" ? themeClass.trim() : ""
  if (!normalized) return undefined
  const custom = /^theme-custom-.*-(light|dark)$/.exec(normalized)
  if (custom) return custom[1] as ResolvedThemeMode

  for (const definition of THEME_DEFINITIONS) {
    if (definition.classes.dark === normalized) {
      return themeDefinitionMode(definition) ?? "dark"
    }
    if (definition.classes.light === normalized) {
      return themeDefinitionMode(definition) ?? "light"
    }
  }

  return undefined
}

/**
 * A theme of before December 2026, when Smith had all themes of Shiki
 * ("shiki-catppuccin-mocha", "shiki-pair-one"), as its theme of today.
 */
function currentThemeFamily(oldId: string) {
  if (!oldId.startsWith("shiki-")) return undefined
  const name = oldId.replace(/^shiki-(pair-)?/, "")
  if (/^(one-light|kanagawa-lotus)$/.test(name)) return undefined
  return THEME_FAMILIES.find(
    (id) => id !== "default" && (name === id || name.startsWith(`${id}-`))
  )
}

export function normalizeThemeFamily(value: unknown): ThemeFamily {
  const normalized = typeof value === "string" ? value.trim() : ""

  if (isThemeFamily(normalized)) return normalized

  for (const definition of THEME_DEFINITIONS) {
    if (
      definition.classes.light === normalized ||
      definition.classes.dark === normalized
    ) {
      return definition.id
    }
  }

  return currentThemeFamily(normalized) ?? "default"
}

export function normalizeThemeColorMode(value: unknown): ThemeColorMode {
  if (value === "auto" || value === "system") return "auto"
  if (value === "light" || value === "dark") return value

  return appliedThemeClassColorMode(value) ?? "auto"
}

function resolvedThemeMode(
  mode: ThemeColorMode,
  systemTheme?: string
): ResolvedThemeMode {
  if (mode === "auto") {
    return systemTheme === "dark" ? "dark" : "light"
  }

  return mode
}

export function appliedThemeClass(
  family: ThemeFamily,
  mode: ThemeColorMode,
  systemTheme?: string
): string {
  const definition = getThemeDefinition(normalizeThemeFamily(family))
  const resolvedMode =
    themeDefinitionMode(definition) ?? resolvedThemeMode(mode, systemTheme)

  return definition.classes[resolvedMode]
}

/**
 * The `prefers-color-scheme` of a theme: the theme's own mode, else the
 * chosen mode, where "auto" follows the system. The agent's browser uses it.
 */
export function themeColorScheme(
  family: ThemeFamily,
  mode: ThemeColorMode,
  systemTheme?: string
): ResolvedThemeMode {
  return (
    themeDefinitionMode(getThemeDefinition(normalizeThemeFamily(family))) ??
    resolvedThemeMode(mode, systemTheme)
  )
}

export function themeFamilyLabel(theme: ThemeFamily) {
  return getThemeDefinition(normalizeThemeFamily(theme)).label
}

export function themeFamilyDescription(theme: ThemeFamily) {
  return getThemeDefinition(normalizeThemeFamily(theme)).description
}

export function themeFamilyKeywords(theme: ThemeFamily) {
  const definition = getThemeDefinition(normalizeThemeFamily(theme))

  return [
    definition.id,
    definition.label,
    definition.description,
    ...definition.keywords,
  ]
}

export function themeColorModeLabel(
  mode: ThemeColorMode,
  systemTheme?: string
) {
  if (mode === "auto") {
    if (!systemTheme) return "Auto"

    return `Auto (${resolvedThemeMode(mode, systemTheme) === "light" ? "Light" : "Dark"})`
  }

  return mode === "light" ? "Light" : "Dark"
}
