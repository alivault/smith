import {
  allow,
  type Ctx,
  deny,
  type FacetHost,
  PI_WORKSPACE,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1"
import { ModelProvider } from "@earendil-works/pi-roam/v1/providers"
import {
  callerKey,
  OwnerAccess,
  ServerRuntime,
  SessionAccess,
  thingAs,
} from "@earendil-works/pi-roam/v1/server"
import { type Prompt, PromptParts, PromptWorker } from "./contract.ts"
import { Counter } from "./count.ts"

export function servePrompt(host: FacetHost<PiRoamPrincipal>) {
  const counter = new Counter()
  // Said once for each reason, so a log shows why there are only estimates.
  const said = new Set<string>()
  host.serve(
    PromptParts,
    ({ session }, _principal, _admitted, self) => {
      const runtime = self.registry(ServerRuntime)
      const asProvider = thingAs(self, ModelProvider)
      async function counts(prompt: Prompt, root: Ctx<PiRoamPrincipal>) {
        if (!prompt.model) return
        try {
          const ref = await asProvider(
            { workspace: PI_WORKSPACE, thing: prompt.model.provider },
            root
          )
          const { providerType, method } = ref.info.value
          if (providerType !== "anthropic") return
          const { auth } = await ref.authorize!({}, root)
          if (!auth.apiKey || auth.baseUrl) return
          return await counter.count(
            prompt,
            auth.apiKey,
            method === "oauth",
            AbortSignal.timeout(30_000)
          )
        } catch (error) {
          const why = error instanceof Error ? error.message : "unknown"
          if (!said.has(why)) {
            said.add(why)
            console.warn(`Smith: no token counts from Anthropic: ${why}`)
          }
        }
      }
      return {
        read: ({ conversation, count }, ctx) =>
          runtime.value.host.root(async (root) => {
            const worker = await root.get(PromptWorker, { session })
            const prompt = await worker.read({ conversation }, root)
            const counted = count ? await counts(prompt, root) : undefined
            return { prompt, ...(counted ? { counts: counted } : {}) }
          }, ctx),
      }
    },
    {
      admit({ session }, principal, self) {
        const key = { callerKey: callerKey(principal) }
        const { owner } = self.get(OwnerAccess, key)
        const { answer } = self.get(SessionAccess, { session, ...key })
        return self.derive([owner, answer], ([yes, access]) =>
          principal.kind === "person" && yes && access?.ticks.includes("read")
            ? allow({})
            : deny("The system prompt requires the owner and Read")
        )
      },
    }
  )
}
