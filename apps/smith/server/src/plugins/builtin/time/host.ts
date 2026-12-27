/**
 * The capabilities that the timers plugin uses from the host: messages to
 * agents, task cancellation, and the permission checks of the tools it adds.
 */
import type { Context } from "@earendil-works/chord/context"
import type {
  ConversationId,
  ToolExecutionResult,
} from "@earendil-works/pi-durable"

import type { SmithPluginServices } from "../../contract.ts"

export type TimeHost = {
  notify(
    conversationId: ConversationId,
    text: string,
    requestId: string,
    context: Context
  ): Promise<void>
  cancelTask(taskId: string, context: Context): Promise<void>
  actionDenied(
    conversationId: ConversationId,
    action: string
  ): Promise<ToolExecutionResult | undefined>
  commandRefusal(
    conversationId: ConversationId,
    command: string,
    cwd: string
  ): Promise<string | undefined>
}

export function timeHost(services: SmithPluginServices): TimeHost {
  return {
    notify: (conversationId, text, requestId, context) =>
      services.agents.notify(conversationId, text, requestId, context),
    cancelTask: (taskId, context) => services.tasks.cancel(taskId, context),
    actionDenied: (conversationId, action) =>
      services.agents.actionDenied(conversationId, action),
    commandRefusal: (conversationId, command, cwd) =>
      services.agents.commandRefusal(conversationId, command, cwd),
  }
}
