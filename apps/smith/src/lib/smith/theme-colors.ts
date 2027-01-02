export const THEME_COLOR_NAMES = {
  background: "the page",
  foreground: "the text",
  card: "menus, dialogs and the composer; in a dark theme a bit lighter than the page",
  primary: "the user's messages and main buttons; white text is on it",
  "primary-text": "the accent as text, links and icons on the page",
  muted: "quiet areas: code blocks, fields",
  "muted-foreground": "quiet text",
  "sidebar-accent": "the current row of a list",
  border: "lines",
  success: "the dot of what runs, added lines; a green",
  warning: "warnings",
  danger: "errors, removed lines",
  "inline-code-foreground": "code in a sentence",
  "code-comment": "code",
  "code-keyword": "code",
  "code-string": "code",
  "code-number": "code",
  "code-title": "code: functions",
  "code-meta": "code: punctuation",
  "code-variable": "code",
  "code-symbol": "code",
  "code-selection": "selected code",
} as const

export type ThemeColorName = keyof typeof THEME_COLOR_NAMES
export type ThemeColors = Record<ThemeColorName, string>
export type ThemeMode = "light" | "dark"

export type ThemeColorInput = Partial<ThemeColors> & {
  background: string
  foreground: string
  accent?: string
}

export type ThemeFile = {
  name: string
  description?: string
  light?: ThemeColorInput
  dark?: ThemeColorInput
}

export type CustomTheme = ThemeFile & { id: string }

export const THEME_CONTRAST_RULES: ReadonlyArray<
  readonly [text: ThemeColorName, on: ThemeColorName, least: number]
> = [
  ["foreground", "background", 7],
  ["foreground", "sidebar-accent", 5.5],
  ["muted-foreground", "background", 4.5],
  ["muted-foreground", "sidebar-accent", 4],
  ["primary-text", "background", 4.5],
  ["danger", "background", 4.5],
  ["success", "background", 3],
  ["inline-code-foreground", "muted", 4.5],
  ["code-comment", "muted", 3.5],
  ["code-keyword", "muted", 4.5],
  ["code-string", "muted", 4.5],
  ["code-number", "muted", 4.5],
  ["code-title", "muted", 4.5],
  ["code-variable", "muted", 4.5],
]

const WHITE_ON_PRIMARY = 4.5

function channels(hex: string) {
  return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as [
    number,
    number,
    number,
  ]
}

function luminance(hex: string) {
  const [red, green, blue] = channels(hex).map((channel) => {
    const value = channel / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }) as [number, number, number]
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

export function contrast(left: string, right: string) {
  const [low, high] = [luminance(left), luminance(right)].sort(
    (a, b) => a - b
  ) as [number, number]
  return (high + 0.05) / (low + 0.05)
}

function mix(color: string, other: string, amount: number) {
  const target = channels(other)
  return `#${channels(color)
    .map((value, index) =>
      Math.round(value * (1 - amount) + target[index]! * amount)
        .toString(16)
        .padStart(2, "0")
    )
    .join("")}`
}

function readable(
  color: string,
  toward: string,
  rules: ReadonlyArray<readonly [on: string, least: number]>
) {
  for (let step = 0; step < 50; step += 1) {
    const next = mix(color, toward, step / 50)
    if (rules.every(([on, least]) => contrast(next, on) >= least)) return next
  }
  return toward
}

const USUAL = {
  light: {
    green: "#4c8a2b",
    amber: "#a86a00",
    red: "#c92a2a",
    purple: "#8839b5",
    blue: "#1f66c1",
    cyan: "#0b7a88",
    orange: "#b35309",
  },
  dark: {
    green: "#8cc570",
    amber: "#e0b569",
    red: "#ee7b80",
    purple: "#c79bf0",
    blue: "#82aaf0",
    cyan: "#7cc7d0",
    orange: "#eba070",
  },
} as const

export function completeThemeColors(
  mode: ThemeMode,
  input: ThemeColorInput
): ThemeColors {
  const { accent, ...given } = input
  const { background, foreground } = given
  const dark = mode === "dark"
  const usual = USUAL[mode]
  const toward = dark ? "#ffffff" : "#000000"
  const tint = (amount: number) => mix(background, foreground, amount)

  const card =
    given.card ?? (dark ? tint(0.05) : mix(background, "#ffffff", 0.6))
  const muted = given.muted ?? tint(dark ? 0.08 : 0.05)
  const selected = given["sidebar-accent"] ?? tint(dark ? 0.12 : 0.08)
  const main = accent ?? given["primary-text"] ?? given.primary ?? usual.blue
  const onPage = (color: string, least = 4.5) =>
    readable(color, toward, [[background, least]])
  const code = (color: string, least = 4.5) =>
    readable(color, toward, [
      [muted, least],
      [background, least],
    ])

  return {
    card,
    primary: readable(main, "#000000", [["#ffffff", WHITE_ON_PRIMARY]]),
    "primary-text": onPage(main),
    muted,
    "muted-foreground": readable(tint(0.6), toward, [
      [background, 4.5],
      [selected, 4],
      [card, 4.5],
    ]),
    "sidebar-accent": selected,
    border: tint(dark ? 0.16 : 0.14),
    success: onPage(usual.green, 3),
    warning: onPage(usual.amber, 3),
    danger: onPage(usual.red),
    "inline-code-foreground": code(usual.orange),
    "code-comment": code(tint(0.5), 3.5),
    "code-keyword": code(usual.purple),
    "code-string": code(usual.green),
    "code-number": code(usual.orange),
    "code-title": code(usual.blue),
    "code-meta": code(tint(0.65)),
    "code-variable": code(usual.cyan),
    "code-symbol": code(usual.orange),
    "code-selection": mix(background, main, dark ? 0.3 : 0.2),
    ...given,
  }
}

export function faintThemeColors(colors: ThemeColors) {
  const problems: Array<string> = []
  const check = (
    text: string,
    textName: string,
    on: ThemeColorName,
    least: number
  ) => {
    const value = contrast(text, colors[on])
    if (value < least - 0.01)
      problems.push(
        `${textName} on ${on} has a contrast of ${(Math.floor(value * 10) / 10).toFixed(1)}, and needs ${least}`
      )
  }
  check("#ffffff", "white text", "primary", WHITE_ON_PRIMARY)
  for (const [text, on, least] of THEME_CONTRAST_RULES)
    check(colors[text], text, on, least)
  return problems
}

export function faintThemeText(theme: ThemeFile) {
  const modes = (["light", "dark"] as const).filter((mode) => theme[mode])
  return modes.flatMap((mode) =>
    faintThemeColors(completeThemeColors(mode, theme[mode]!)).map((problem) =>
      modes.length > 1 ? `${mode}: ${problem}` : problem
    )
  )
}

const ID = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/

export function isThemeId(value: unknown): value is string {
  return typeof value === "string" && ID.test(value)
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function hexColor(value: unknown) {
  if (typeof value !== "string") return undefined
  const hex = value.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(hex)) return hex
  if (/^#[0-9a-f]{3}$/.test(hex))
    return `#${[...hex.slice(1)].map((digit) => digit + digit).join("")}`
  return undefined
}

function parseColors(
  mode: ThemeMode,
  value: unknown,
  problems: Array<string>
): ThemeColorInput | undefined {
  const colors = record(value)
  if (!colors) {
    problems.push(`${mode} must be an object with colors`)
    return undefined
  }
  const parsed: Record<string, string> = {}
  for (const [name, color] of Object.entries(colors)) {
    if (name !== "accent" && !Object.hasOwn(THEME_COLOR_NAMES, name)) {
      problems.push(`${mode}: there is no color "${name.slice(0, 40)}"`)
      continue
    }
    const hex = hexColor(color)
    if (hex) parsed[name] = hex
    else problems.push(`${mode}: ${name} must be a color as #1a2b3c`)
  }
  for (const name of ["background", "foreground"])
    if (!Object.hasOwn(colors, name))
      problems.push(`${mode}: ${name} is missing`)
  if (!["accent", "primary", "primary-text"].some((name) => name in colors))
    problems.push(`${mode}: accent is missing`)
  const { background, foreground } = parsed
  if (!background || !foreground) return undefined
  if (luminance(background) > luminance(foreground) !== (mode === "light"))
    problems.push(
      `${mode}: the background must be ${mode === "light" ? "lighter" : "darker"} than the foreground`
    )
  return { ...parsed, background, foreground }
}

export function parseThemeFile(value: unknown): ThemeFile {
  const file = record(value)
  if (!file) throw new Error("A theme is a JSON object")
  const problems: Array<string> = []
  for (const key of Object.keys(file))
    if (!["name", "description", "light", "dark"].includes(key))
      problems.push(`there is no field "${key.slice(0, 40)}"`)
  const text = (key: "name" | "description", most: number) => {
    if (file[key] === undefined) return ""
    const found = typeof file[key] === "string" ? file[key].trim() : ""
    if (!found || found.length > most)
      problems.push(`${key} must be a text of at most ${most} characters`)
    return found
  }
  const name = text("name", 40)
  const description = text("description", 120)
  if (file.name === undefined) problems.push("name is missing")
  if (file.light === undefined && file.dark === undefined)
    problems.push("give the colors of light, dark, or both")
  const light =
    file.light === undefined
      ? undefined
      : parseColors("light", file.light, problems)
  const dark =
    file.dark === undefined
      ? undefined
      : parseColors("dark", file.dark, problems)
  if (problems.length > 0) throw new Error(problems.join("; "))
  return {
    name,
    ...(description ? { description } : {}),
    ...(light ? { light } : {}),
    ...(dark ? { dark } : {}),
  }
}

export function themeCss(
  themeClass: string,
  mode: ThemeMode,
  colors: ThemeColors
) {
  const values = Object.entries(colors)
    .map(([name, color]) => `--${name}:${color}`)
    .join(";")
  return `:root.${themeClass}{color-scheme:${mode};${values}}`
}

export function customThemeClass(id: string, mode: ThemeMode) {
  return `theme-custom-${id.replaceAll("-", "_")}-${mode}`
}

export function customThemeCss(theme: CustomTheme) {
  return (["light", "dark"] as const)
    .filter((mode) => theme[mode])
    .map((mode) =>
      themeCss(
        customThemeClass(theme.id, mode),
        mode,
        completeThemeColors(mode, theme[mode]!)
      )
    )
    .join("\n")
}
