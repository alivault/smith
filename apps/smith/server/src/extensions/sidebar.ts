/**
 * The `sidebar` extension: the deferred `sidebar` tool lets an agent manage
 * the projects of the user's sidebar, on this machine or on another machine
 * of the hub (see `services/sidebar.ts`).
 *
 * Every action but `list` is the profile action `sidebar.change`, so the
 * reviewer and read-only profiles can only list.
 */
import Type from "typebox"
import { defineExtension, defineTool } from "@earendil-works/pi-durable"

import { StringEnum } from "../core/schema.ts"
import {
  formatSidebarResult,
  parseSidebarRequest,
  SIDEBAR_ACTIONS,
  SIDEBAR_CHANGE_ACTION,
} from "../services/sidebar.ts"
import type { HostBridge } from "./host.ts"
import { cwdOf, deniedAction, errorResult, json, textResult } from "./util.ts"

export const SIDEBAR_TOOL_DESCRIPTION = [
  "Manage the projects in the user's Smith sidebar. Change the sidebar only when the user asks for it.",
  "Actions: list (projects in order: path, collapsed, agent counts; and the pinned agents);",
  "add (path: the folder must exist; to N, top, before, or after for the place; a listed project is not an error);",
  "remove (path: hides the project, like Remove from List; it deletes no files and no agents);",
  "move (path and one of: to N (from 1), top, bottom, before P, after P);",
  "collapse, expand (path); pin, unpin (agent);",
  "show (path or agent: the user's open Smith pages go to it; open: true also opens the project's most recent agent). show changes what the user sees: use it only when the user asks.",
  "path: absolute, ~/…, relative to your folder, or the name of a listed project.",
].join(" ")

export function createSidebarExtension(host: HostBridge) {
  const sidebarTool = defineTool({
    name: "sidebar",
    description: SIDEBAR_TOOL_DESCRIPTION,
    parameters: Type.Object({
      action: StringEnum([...SIDEBAR_ACTIONS]),
      path: Type.Optional(
        Type.String({ description: "A project folder or a project's name" })
      ),
      agent: Type.Optional(
        Type.String({ description: "An agent ID, e.g. s12 (pin, unpin, show)" })
      ),
      to: Type.Optional(
        Type.Integer({ minimum: 1, description: "A place from 1 (add, move)" })
      ),
      before: Type.Optional(Type.String()),
      after: Type.Optional(Type.String()),
      top: Type.Optional(Type.Boolean()),
      bottom: Type.Optional(Type.Boolean()),
      open: Type.Optional(
        Type.Boolean({ description: "show: also open the most recent agent" })
      ),
      machine: Type.Optional(
        Type.String({
          description:
            "Another machine of this Smith hub (label or ID); default: this one",
        })
      ),
    }),
    replay: "safe",
    async execute(args, api, context) {
      const action = String(args.action)
      if (action !== "list") {
        const denied = deniedAction(
          host,
          api.conversationId,
          SIDEBAR_CHANGE_ACTION
        )
        if (denied) return denied
      }
      const services = await host.ready(context.abortSignal)
      if (!services.sidebar)
        return errorResult("The sidebar is not available here.")
      const machine =
        typeof args.machine === "string" && args.machine.trim()
          ? args.machine.trim()
          : undefined
      try {
        const request = parseSidebarRequest({
          ...(args as Record<string, unknown>),
          // Relative paths are from the agent's folder, on this machine.
          ...(machine ? {} : { cwd: await cwdOf(api, context) }),
        })
        const result = await services.sidebar.run(request, machine)
        return textResult(formatSidebarResult(result), {
          details: json(result),
        })
      } catch (error) {
        return errorResult(
          error instanceof Error ? error.message : String(error)
        )
      }
    },
  })

  return defineExtension({ name: "sidebar", tools: [sidebarTool] })
}
