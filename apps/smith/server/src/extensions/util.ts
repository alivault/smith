import type { Context } from "@earendil-works/chord/context"
import type {
  ConversationHandle,
  ConversationId,
} from "@earendil-works/pi-durable"

import { actionRemoved, findProfile } from "../core/profiles.ts"
import { errorResult } from "../core/toolkit.ts"
import { conversationOf, agentIdOf, type HostBridge } from "./host.ts"

export {
  clip,
  cwdOf,
  errorResult,
  formatDuration,
  json,
  parseDuration,
  posixShell,
  runCommand,
  tail,
  textResult,
  type CommandResult,
} from "../core/toolkit.ts"
export {
  registerState,
  stateKinds,
  stateProviders,
  type StateProvider,
} from "../core/agent-state.ts"

export async function notifyAgent(
  host: HostBridge,
  open: (id: ConversationId) => Promise<ConversationHandle | undefined>,
  conversationId: ConversationId,
  text: string,
  requestId: string,
  context: Context
) {
  const services = await host.ready(context.abortSignal)
  const current =
    services.agents.current(agentIdOf(conversationId)) ??
    agentIdOf(conversationId)
  const target = await open(conversationOf(current))
  if (!target) return
  await target.submit(
    { type: "input", content: text, requestId, whenBusy: "steer" },
    context
  )
}

export function deniedAction(
  host: HostBridge,
  conversationId: ConversationId,
  action: string
) {
  const services = host.current
  const id = agentIdOf(conversationId)
  if (!services?.agents.has(id)) return undefined
  const meta = services.agents.meta(id)
  const profile = findProfile(meta.profile, services.settings().profiles)
  const removed = actionRemoved(
    action,
    profile?.name === "full" ? undefined : profile,
    {
      ...(meta.parent ? { subagent: { parent: meta.parent } } : {}),
      ...(meta.limits ? { limits: meta.limits } : {}),
    }
  )
  return removed
    ? errorResult(
        `This agent may not use ${action}: its profile or its limits remove it.${meta.parent ? " Ask your parent for it with a Question." : ""}`
      )
    : undefined
}
