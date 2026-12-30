/**
 * The `tabs` extension: the deferred `tabs` tool lets an agent open, close
 * and arrange the tabs and panes beside its own conversation, in the window
 * that the user used last (see `services/window-tabs.ts`). The page does the
 * work, with the same rules as the user's own drags and shortcuts
 * (`features/smith/tabs-request.ts`).
 */
import Type from "typebox"
import { defineExtension, defineTool } from "@earendil-works/pi-durable"

import { StringEnum } from "../core/schema.ts"
import type { TabsChange } from "../services/window-tabs.ts"
import { agentIdOf, type HostBridge } from "./host.ts"
import { resolveOpenFile } from "./open-file.ts"
import { cwdOf, errorResult, textResult } from "./util.ts"

export const TABS_TOOL_DESCRIPTION = [
  "Open, close, and arrange the tabs and panes of the user's Smith window beside this conversation (Smith's own tabs, not those of a web browser). Change them only when the user asks for it.",
  "Without changes: the panes with their tabs and sizes, and the tabs that can open. Look first when the request depends on what is there ('the pane on the right', 'close the rest'). The result of a change is the new layout.",
  "changes run in order, all or none:",
  "open (tab: opens it, or shows and moves an open one; alone: in the usual pane; with side and of: in a pane of its own at that side of the pane that has the tab `of`, or of the whole area with of: all; with `with`: in the pane of that tab; with before: in front of that tab);",
  "close (tab); expand (tab: only its pane shows); restore (all panes show again);",
  "resize (tab, and width or height: percent of the whole area, for its pane).",
  "Tabs: conversation (always there, can move), changes, history, github, linear, browser, terminal, files, the other names that the layout gives, or the path of a file.",
  "On a phone, only open works.",
].join(" ")

const tabName = (description: string) =>
  Type.Optional(Type.String({ description }))
const percent = () => Type.Optional(Type.Number({ minimum: 1, maximum: 100 }))

export function createTabsExtension(host: HostBridge) {
  const tabsTool = defineTool({
    name: "tabs",
    description: TABS_TOOL_DESCRIPTION,
    parameters: Type.Object({
      changes: Type.Optional(
        Type.Array(
          Type.Object({
            action: StringEnum([
              "open",
              "close",
              "expand",
              "restore",
              "resize",
            ] as const),
            tab: tabName("A tab, or the path of a file"),
            side: Type.Optional(
              StringEnum(["left", "right", "above", "below"] as const)
            ),
            of: tabName("open with side: a tab of the pane to split, or all"),
            with: tabName("open: a tab of the pane to go to"),
            before: tabName("open: the tab to go in front of"),
            width: percent(),
            height: percent(),
          }),
          { maxItems: 30 }
        )
      ),
    }),
    replay: "safe",
    async execute(args, api, context) {
      const services = await host.ready(context.abortSignal)
      if (!services.tabs) return errorResult("Tabs are not available here.")
      const own = agentIdOf(api.conversationId)
      const cwd = await cwdOf(api, context)
      try {
        const changes = await Promise.all(
          ((args.changes ?? []) as TabsChange[]).map(async (change) => {
            if (change.action !== "open" || !change.tab) return change
            // The page looks for a tab with this name first.
            const target = await resolveOpenFile(cwd, {
              path: change.tab,
            }).catch(() => undefined)
            return target ? { ...change, file: target.path } : change
          })
        )
        return textResult(
          await services.tabs.run(
            services.agents.current(own) ?? own,
            changes,
            context.abortSignal
          )
        )
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : String(error)
        )
      }
    },
  })

  return defineExtension({ name: "tabs", tools: [tabsTool] })
}
