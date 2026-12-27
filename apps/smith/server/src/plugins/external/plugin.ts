/**
 * One external plugin, exposed to Smith as an ordinary Smith plugin.
 *
 * Its tools and commands run in the plugin's own permission-restricted Node
 * process. The host only holds the versioned IPC wrapper, so plugin code
 * never receives the Harness, Smith's services, or its credentials.
 */
import { defineExtension, defineTool } from "@earendil-works/pi-durable"
import { join } from "node:path"

import { cwdOf, textResult } from "../toolkit.ts"
import type { SmithPlugin } from "../contract.ts"
import { PLUGIN_ID } from "../manifest.ts"
import type { ExternalPluginManifest } from "./contract.ts"
import {
  ExternalWorker,
  type ExternalCommandInfo,
  type ExternalReady,
  type ExternalToolInfo,
} from "./worker.ts"

const TOOL_NAME = /^[a-z][a-z0-9_]*$/
const MAX_CONTRIBUTIONS = 100

export function createExternalPlugin(
  manifest: ExternalPluginManifest,
  directory: string,
  hostDataDir: string
): SmithPlugin {
  return {
    manifest: {
      id: manifest.id,
      title: manifest.title,
      version: manifest.version,
      ...(manifest.configuration
        ? { configuration: manifest.configuration }
        : {}),
    },
    async contribute(contributions) {
      const { worker, ready } = await ExternalWorker.start({
        id: manifest.id,
        directory,
        entry: manifest.entry,
        dataDir: join(hostDataDir, "plugin-data", manifest.id),
      })
      try {
        const { tools, commands } = validateReady(manifest.id, ready)
        contributions.dispose(() => worker.close())
        contributions.extension(
          defineExtension({
            name: `plugin:${manifest.id}`,
            tools: tools.map((tool) =>
              defineTool({
                name: tool.name,
                description: tool.description,
                parameters: tool.parameters,
                ...(tool.replay ? { replay: tool.replay } : {}),
                async execute(args, api, context) {
                  const result = await worker.tool(tool.name, args, {
                    cwd: await cwdOf(api, context),
                    conversationId: String(api.conversationId),
                    config: contributions.services.config.get(),
                    dataDir: worker.dataDir,
                  })
                  return textResult(result.text, {
                    ...(result.isError ? { isError: true } : {}),
                    ...(result.details !== undefined
                      ? { details: result.details }
                      : {}),
                  })
                },
              })
            ),
          })
        )
        for (const command of commands)
          contributions.command(command.name, {
            readOnly: command.readOnly,
            run(input, services) {
              return worker.command(
                command.name,
                {
                  agentId: input.agentId,
                  conversationId: String(input.conversationId),
                  body: input.body,
                },
                {
                  config: services.config.get(),
                  dataDir: worker.dataDir,
                }
              )
            },
          })
      } catch (error) {
        await worker.close().catch(() => undefined)
        throw error
      }
    },
  }
}

function validateReady(id: string, ready: ExternalReady): ExternalReady {
  if (!Array.isArray(ready?.tools) || !Array.isArray(ready.commands))
    throw new Error(`Plugin ${id} returned invalid contributions`)
  if (ready.tools.length + ready.commands.length > MAX_CONTRIBUTIONS)
    throw new Error(`Plugin ${id} declares too many contributions`)
  const tools = ready.tools.map((tool) => validateTool(id, tool))
  const commands = ready.commands.map((command) => validateCommand(id, command))
  const toolNames = new Set(tools.map((tool) => tool.name))
  if (toolNames.size !== tools.length)
    throw new Error(`Plugin ${id} declares a tool twice`)
  const commandNames = new Set(commands.map((command) => command.name))
  if (commandNames.size !== commands.length)
    throw new Error(`Plugin ${id} declares a command twice`)
  return { tools, commands }
}

function validateTool(id: string, tool: ExternalToolInfo): ExternalToolInfo {
  if (typeof tool?.name !== "string" || !TOOL_NAME.test(tool.name))
    throw new Error(
      `Plugin ${id} has an invalid tool name: ${String(tool?.name)}`
    )
  if (typeof tool.description !== "string" || !tool.description.trim())
    throw new Error(`Plugin ${id} tool ${tool.name} needs a description`)
  if (
    !tool.parameters ||
    typeof tool.parameters !== "object" ||
    Array.isArray(tool.parameters)
  )
    throw new Error(`Plugin ${id} tool ${tool.name} needs a JSON Schema`)
  if (
    tool.replay !== undefined &&
    tool.replay !== "safe" &&
    tool.replay !== "unsafe"
  )
    throw new Error(`Plugin ${id} tool ${tool.name} has an invalid replay mode`)
  return {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
    ...(tool.replay ? { replay: tool.replay } : {}),
  }
}

function validateCommand(
  id: string,
  command: ExternalCommandInfo
): ExternalCommandInfo {
  if (typeof command?.name !== "string" || !PLUGIN_ID.test(command.name))
    throw new Error(
      `Plugin ${id} has an invalid command name: ${String(command?.name)}`
    )
  if (typeof command.readOnly !== "boolean")
    throw new Error(`Plugin ${id} command ${command.name} needs readOnly`)
  return { name: command.name, readOnly: command.readOnly }
}
