import Type from "typebox"
import { defineExtension, defineTool } from "@earendil-works/pi-durable"

import { StringEnum } from "../core/schema.ts"
import type { HostBridge, HostPlugins } from "./host.ts"
import { errorResult, textResult } from "./util.ts"

export const PLUGIN_TOOL_DESCRIPTION = [
  "Make plugins for Smith: a tab with the user's own page beside the conversation, tools for agents, or both. An open Smith shows each saved change at once.",
  "Use it when the user asks for a plugin, or for a tool, a board, a dashboard or a small app that lives in Smith.",
  "Actions: guide (how to write one, and the folder: read it first);",
  "list (the user's plugins, with the errors of their code and pages: check it after each change).",
].join(" ")

function guide(folder: string) {
  return `# A Smith plugin

A folder with plain files. No build step, no packages from npm. Write it with your file tools:

${folder}/<id>/
  plugin.json
  index.mjs        optional: tools for agents and commands for the page
  page/index.html  optional: the tab
  page/icon.svg    optional: its icon, one color, 24x24

The folder name is the id: small letters, digits and -.

## plugin.json

{
  "id": "habits",
  "title": "Habits",
  "version": "1.0.0",
  "apiVersion": 1,
  "entry": "index.mjs",
  "tab": { "page": "page/index.html", "icon": "page/icon.svg" }
}

Write plugin.json last, when the other files exist. Leave out entry or tab when you do not need it.

## index.mjs

import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"

const load = (dir) => readFile(join(dir, "data.json"), "utf8").then(JSON.parse).catch(() => [])
const save = (dir, items) => writeFile(join(dir, "data.json"), JSON.stringify(items))

export default {
  commands: [
    { name: "list", readOnly: true, run: async (input, { dataDir }) => load(dataDir) },
    { name: "add", run: async ({ body }, { dataDir }) => {
      const items = [...(await load(dataDir)), String(body.name)]
      await save(dataDir, items)
      return items
    } },
  ],
  tools: [{
    name: "habits_list",
    description: "The habits of the user.",
    parameters: { type: "object", properties: {} },
    replay: "safe",
    execute: async (args, { dataDir }) => ({ text: (await load(dataDir)).join("\\n") }),
  }],
}

It runs in its own Node process. It can read its folder and write in dataDir only: no network, no child processes. Keep all data in dataDir, because each change of the code starts the process again. Command names: small letters, digits and -. Tool names: small letters, digits and _, and start them with the id. Return JSON from a command, and { text } from a tool. Mark what only reads with readOnly or replay: "safe": after all others, open pages get onChange.

## The page

Plain HTML, CSS and JavaScript; your own files with relative paths. window.smith is there before your scripts:

const items = await smith.run("add", { name: "Read" })   a command; throws its error
smith.onChange(load)                                     data changed, also by an agent
smith.context                                            { agentId, cwd, colorMode }
smith.onContext((context) => {})                         another agent, folder or mode

The page is in a sandbox: no network, no localStorage, no cookies, no access to Smith. Files from a CDN do not load: write the code yourself or save the file in the folder. Links to websites open in the browser.

Look: Smith sets its colors as CSS variables, also when the theme changes: --background, --foreground, --card, --muted, --muted-foreground, --border, --primary (a fill, with --primary-foreground on it), --primary-text (the accent as text), --hover, --success, --warning, --danger. Use them for all colors. Base styles for the body, fields and links are there. The tab can be 220 px wide or fill the window: make the layout fluid. Match Smith: quiet, one line for each item, no big title that repeats the name of the tab.

## Then

1. Use list to see errors. Errors of the page come only while the user has its tab open.
2. A new plugin is off. Smith shows the user a button to turn it on: only the user decides that. Tell them.
3. Each saved file shows at once. If new code does not load, the last version that worked stays.`
}

function stateOf(plugin: ReturnType<HostPlugins["list"]>["plugins"][number]) {
  if (plugin.error) return `error: ${plugin.error}`
  return plugin.enabled ? "on" : "off (the user turns it on)"
}

function listText({ plugins, broken }: ReturnType<HostPlugins["list"]>) {
  if (plugins.length + broken.length === 0) return "The user has no plugins."
  return [
    ...plugins.flatMap((plugin) => [
      `- ${plugin.id}: ${plugin.title}, ${stateOf(plugin)}`,
      ...plugin.pageErrors.map((error) => `  - error of the page: ${error}`),
    ]),
    ...broken.map(({ folder, error }) => `- ${folder}: error: ${error}`),
  ].join("\n")
}

export function createPluginExtension(host: HostBridge) {
  const pluginTool = defineTool({
    name: "plugin",
    description: PLUGIN_TOOL_DESCRIPTION,
    parameters: Type.Object({ action: StringEnum(["guide", "list"]) }),
    replay: "safe",
    async execute({ action }, _api, context) {
      const { plugins } = await host.ready(context.abortSignal)
      if (!plugins) return errorResult("Plugins are not available here.")
      if (action === "guide") return textResult(guide(plugins.dir))
      await plugins.caughtUp()
      return textResult(`${listText(plugins.list())}\nFolder: ${plugins.dir}`)
    },
  })
  return defineExtension({ name: "plugin", tools: [pluginTool] })
}
