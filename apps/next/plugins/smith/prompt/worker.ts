import {
  allow,
  constant,
  type Context,
  deny,
  type FacetHost,
  invalid,
  type PiRoamPrincipal,
  reportError,
  until,
} from "@earendil-works/pi-roam/v1"
import {
  type ConversationKey,
  conversationId,
} from "@earendil-works/pi-roam/v1/harness"
import type { ProviderId } from "@earendil-works/pi-roam/v1/providers"
import {
  type OpenHarness,
  SessionHarness,
} from "@earendil-works/pi-roam/v1/worker/harness"
import { type Prompt, PromptWorker } from "./contract.ts"

type Tool = { name: string; description: string; parameters: unknown }
const shape = ({ name, description, parameters }: Tool) => ({
  name,
  description,
  input: JSON.stringify(parameters),
})

async function read(
  open: OpenHarness,
  key: ConversationKey,
  ctx: Context
): Promise<Prompt> {
  const id = conversationId(key)
  const conversation = await open.durable.conversation(id, ctx)
  if (!conversation) throw invalid("args", "prompt: no such conversation")
  const agent = await conversation.agent(ctx)
  const { messages } = await conversation.context(ctx)
  let parts = new Map<string, string>()
  let tools = new Map<string, Prompt["tools"][number]>()
  let systems = 0
  // As the model has it: each system message changes the ones before it. A
  // changed part keeps its place.
  for (const message of messages) {
    if (message.role !== "system") continue
    systems++
    const other =
      typeof message.content === "string"
        ? message.content
        : message.content.map((part) => part.text).join("")
    if (other)
      parts.set("", [parts.get(""), other].filter(Boolean).join("\n\n"))
    for (const [name, text] of Object.entries(message.sections ?? {}))
      if (text === null) parts.delete(name)
      else parts.set(name, text)
    for (const tool of message.toolsRemoved ?? []) tools.delete(tool.name)
    for (const tool of message.toolsAdded ?? [])
      tools.set(tool.name, shape(tool))
  }
  if (systems === 0) {
    const at = await open.location(key, ctx)
    const env = at && (await open.env(at, ctx))
    parts = new Map()
    for (const section of agent.sections) {
      try {
        const text = await section.render(
          { conversationId: id, agent, env, shown: {}, read: open.durable },
          ctx
        )
        if (text !== undefined)
          parts.set(
            section.key,
            section.tag === false
              ? text
              : `<${section.key}>\n${text}\n</${section.key}>`
          )
      } catch (error) {
        if (ctx.abortSignal?.aborted) throw error
        // The agent leaves out a part that fails, too.
        reportError(`prompt: ${section.key}`, error, ctx)
      }
    }
    tools = new Map(agent.tools.map((tool) => [tool.name, shape(tool)]))
  }
  const plugins = new Map(
    agent.extensions.flatMap((extension) =>
      (extension.sections ?? []).map((section) => [section.key, extension.name])
    )
  )
  return {
    sent: systems > 0,
    updates: Math.max(0, systems - 1),
    parts: Array.from(parts, ([name, text]) => {
      const from = plugins.get(name)
      return { key: name, text, ...(from ? { plugin: from } : {}) }
    }),
    tools: [...tools.values()],
    ...(agent.model
      ? {
          model: {
            // Roam names each model provider by its thing.
            provider: agent.model.provider as ProviderId,
            model: agent.model.modelId,
          },
        }
      : {}),
  }
}

export function servePromptWorker(host: FacetHost<PiRoamPrincipal>) {
  host.serve(
    PromptWorker,
    (_params, _principal, _admission, self) => {
      const harness = self.registry(SessionHarness)
      return {
        read: async ({ conversation }, ctx) =>
          read(
            (await until(harness, (open) => open !== undefined, ctx))!,
            conversation,
            ctx
          ),
      }
    },
    {
      admit: (_args, principal) =>
        constant(
          principal.kind === "server"
            ? allow({})
            : deny("prompt: only the server may ask the worker")
        ),
    }
  )
}
