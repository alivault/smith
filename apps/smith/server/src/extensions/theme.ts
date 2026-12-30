/**
 * The `theme` extension: the deferred `theme` tool lets an agent make and
 * change the user's own themes (`services/themes.ts`). The user chooses a
 * theme in Smith; the tool never changes which one a window shows.
 *
 * `save` and `remove` are the profile action `theme.change`, so the reviewer
 * and read-only profiles can only look.
 */
import Type from "typebox"
import { defineExtension, defineTool } from "@earendil-works/pi-durable"

import {
  completeThemeColors,
  faintThemeText,
  isThemeId,
  parseThemeFile,
  THEME_COLOR_NAMES,
  type ThemeFile,
} from "../../../src/lib/smith/theme-colors.ts"
import { THEME_PALETTES } from "../../../src/lib/smith/theme-palettes.ts"
import { StringEnum } from "../core/schema.ts"
import type { HostBridge } from "./host.ts"
import { deniedAction, errorResult, textResult } from "./util.ts"

export const THEME_CHANGE_ACTION = "theme.change"

export const THEME_TOOL_DESCRIPTION = [
  "Make and change the user's own color themes for Smith. Change or remove a theme only when the user asks for it.",
  "Actions: list (the user's themes, and those of Smith);",
  "read (id: all colors of a theme, also of one of Smith's, as a start for a new one);",
  "save (id, theme: a new theme, or all of a changed one; an open Smith shows the change at once);",
  "remove (id: deletes the file).",
  'theme: { "name": "Ocean", "description": "Deep blue and sand.", "dark": { "background": "#0b1a24", "foreground": "#d5e3ea", "accent": "#4fb3d9" } }, with light, dark or both. Colors are hex.',
  "background, foreground and accent are enough: Smith works out the rest in a readable lightness. Give another color only when it matters for the look:",
  `${Object.entries(THEME_COLOR_NAMES)
    .filter(([name]) => name !== "background" && name !== "foreground")
    .map(([name, use]) => (use === "code" ? name : `${name} (${use})`))
    .join(", ")}.`,
  "The result names text that is hard to read: fix it, unless the user wants it so.",
  "The user chooses the theme in Settings, Theme; you cannot. The themes are on the machine whose Smith the user opens.",
].join(" ")

const PALETTES: Record<string, Omit<ThemeFile, "name">> = THEME_PALETTES

function modesOf(theme: Pick<ThemeFile, "light" | "dark">) {
  return (["light", "dark"] as const).filter((mode) => theme[mode])
}

function allColors(theme: Pick<ThemeFile, "light" | "dark">) {
  return Object.fromEntries(
    modesOf(theme).map((mode) => [
      mode,
      completeThemeColors(mode, theme[mode]!),
    ])
  )
}

export function createThemeExtension(host: HostBridge) {
  const themeTool = defineTool({
    name: "theme",
    description: THEME_TOOL_DESCRIPTION,
    parameters: Type.Object({
      action: StringEnum(["list", "read", "save", "remove"]),
      id: Type.Optional(
        Type.String({
          description: "The file name: small letters, digits and -",
        })
      ),
      theme: Type.Optional(
        Type.Object(
          {
            name: Type.String(),
            description: Type.Optional(Type.String()),
            light: Type.Optional(Type.Record(Type.String(), Type.String())),
            dark: Type.Optional(Type.Record(Type.String(), Type.String())),
          },
          { description: "save: the whole theme" }
        )
      ),
    }),
    replay: "safe",
    async execute(args, api, context) {
      const { action } = args
      if (action === "save" || action === "remove") {
        const denied = deniedAction(
          host,
          api.conversationId,
          THEME_CHANGE_ACTION
        )
        if (denied) return denied
      }
      const { themes } = await host.ready(context.abortSignal)
      if (!themes) return errorResult("Themes are not available here.")
      try {
        if (action === "list") {
          const { themes: own, broken } = await themes.list()
          return textResult(
            [
              own.length > 0
                ? "The user's themes:"
                : "The user has no own themes.",
              ...own.map(
                (theme) =>
                  `- ${theme.id}: ${theme.name} (${modesOf(theme).join(" and ")})`
              ),
              ...broken.map(({ file, error }) => `- ${file}: ${error}`),
              `Smith's themes: ${Object.keys(PALETTES).join(", ")}, and default (no colors to read).`,
              `Folder: ${themes.dir}`,
            ].join("\n")
          )
        }
        const id = args.id?.trim() ?? ""
        if (!isThemeId(id))
          return errorResult(
            "id must have only small letters, digits and -, at most 40."
          )
        if (action === "read") {
          const own = await themes.read(id)
          if (own) {
            const { id: _id, ...file } = own
            return textResult(
              `The file:\n${JSON.stringify(file, null, 2)}\n\nAll colors, with those that Smith works out:\n${JSON.stringify(allColors(own))}`
            )
          }
          const palette = Object.hasOwn(PALETTES, id) ? PALETTES[id] : undefined
          return palette
            ? textResult(
                `A theme of Smith. To change it, save it under another id.\n${JSON.stringify(palette)}`
              )
            : errorResult(`There is no theme ${id}.`)
        }
        if (action === "remove")
          return (await themes.remove(id))
            ? textResult(
                `Removed ${id}. A window that used it shows the Default theme.`
              )
            : errorResult(`The user has no theme ${id}.`)
        const theme = parseThemeFile(args.theme)
        const { path, isNew } = await themes.save(id, theme)
        const faint = faintThemeText(theme)
        return textResult(
          [
            isNew
              ? `Made the theme ${theme.name}: ${path}. The user finds it in Settings, Theme.`
              : `Changed the theme ${theme.name}: ${path}. Windows that use it show it now.`,
            ...(faint.length > 0
              ? ["Hard to read:", ...faint.map((line) => `- ${line}`)]
              : ["All text has enough contrast."]),
          ].join("\n")
        )
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : String(error)
        )
      }
    },
  })

  return defineExtension({ name: "theme", tools: [themeTool] })
}
