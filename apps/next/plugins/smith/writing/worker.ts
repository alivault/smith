import {
  allow,
  constant,
  type Context,
  deny,
  type FacetHost,
  type PiRoamPrincipal,
  type RegistryValue,
  until,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1"
import { conversationId } from "@earendil-works/pi-roam/v1/harness"
import { type Models, recordUsage } from "@earendil-works/pi-roam/v1/worker"
import {
  type OpenHarness,
  SessionHarness,
  SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness"
import { TypedModels } from "@earendil-works/pi-roam/v1/worker/providers"
import { WriterWorker } from "./contract.ts"

const none = "Choose a model for this agent first."
/** Asks the agent's own model once, with its permission, on its account. */
export async function askModel(
  {
    harness,
    settings,
    typed,
  }: {
    harness: RegistryValue<OpenHarness | undefined>
    settings: RegistryValue<SessionSettings | null | undefined>
    typed: { readonly value: unknown }
  },
  { prompt, tokens }: { prompt: string; tokens: number },
  ctx: Context
) {
  // A cold agent needs a moment to open, not forever.
  const bounded = withAbortSignal(AbortSignal.timeout(60_000), ctx)
  const fail = (error: string) => ({ text: "", error })
  const open = await until(harness, (v) => v !== undefined, bounded)
  const known = await until(settings, (v) => v?.known === true, bounded)
  if (!open || open.closing || !known?.known) return fail(none)
  await open.ready(bounded)
  const id = conversationId(known.main)
  const talk = await open.durable.conversation(id, bounded)
  const chosen = (await talk?.agent(bounded))?.model
  // lib/conversation-patch.mjs adds the chat models these stand beside.
  const models = (
    typed.value as { smithModels?: () => Models } | undefined
  )?.smithModels?.()
  const model = chosen && models?.getModel(chosen.provider, chosen.modelId)
  if (!models || !model) return fail(none)
  const answer = await models.completeSimple(
    model,
    {
      messages: [{ role: "user", content: prompt, timestamp: Date.now() }],
    },
    {
      maxTokens: Math.min(tokens, model.maxTokens || tokens),
      ...(model.reasoning ? { reasoning: "low" as const } : {}),
      ...(bounded.abortSignal ? { signal: bounded.abortSignal } : {}),
    }
  )
  // It cost what it cost, whatever came of it.
  await open.durable
    .commit(
      (tx) =>
        recordUsage(
          tx,
          id,
          "models",
          `${answer.provider}/${answer.model}`,
          answer.usage
        ),
      ctx
    )
    .catch(() => {})
  const text = answer.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("")
  return text
    ? { text, error: "" }
    : fail(answer.errorMessage?.slice(0, 300) ?? "")
}

export function serveWriterWorker(host: FacetHost<PiRoamPrincipal>) {
  host.serve(
    WriterWorker,
    (_params, _principal, _admission, self) => {
      const harness = self.registry(SessionHarness)
      const settings = self.registry(SessionSettings)
      const typed = self.registry(TypedModels)
      return {
        async complete({ prompt, tokens }, ctx) {
          return askModel({ harness, settings, typed }, { prompt, tokens }, ctx)
        },
      }
    },
    {
      admit: (_params, principal) =>
        constant(
          principal.kind === "server"
            ? allow({})
            : deny("writer: only the server may reach the worker")
        ),
    }
  )
}
