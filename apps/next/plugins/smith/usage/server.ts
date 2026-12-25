import {
  allow,
  BACKGROUND_CONTEXT,
  callerKeyOf,
  deny,
  type FacetHost,
  forbidden,
  PI_WORKSPACE,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1"
import {
  ModelProvider,
  SessionModels,
} from "@earendil-works/pi-roam/v1/providers"
import {
  callerOfPrincipal,
  givesTo,
  OwnerAccess,
  ServerRuntime,
  thingAs,
} from "@earendil-works/pi-roam/v1/server"
import { askUsage, metered, UsageCache, usagePage } from "./ask.ts"
import { ProviderUsage } from "./contract.ts"

export function serveUsage(host: FacetHost<PiRoamPrincipal>) {
  const cache = new UsageCache()
  // Said once for each reason, so a log shows why the bars are missing.
  const said = new Set<string>()
  function note(provider: string, why: string) {
    const line = `Smith: no usage limits from ${provider}: ${why}`
    if (said.has(line)) return
    said.add(line)
    console.warn(line)
  }
  host.serve(
    ProviderUsage,
    ({ workspace, agents }, _principal, _admitted, self) => {
      const runtime = self.registry(ServerRuntime)
      const asProvider = thingAs(self, ModelProvider)
      return {
        read: async ({ provider }, ctx) => {
          // Only a provider that these agents may use, as their pages list it.
          const models = await ctx.get(SessionModels, {
            workspace,
            agents,
          })
          const listed = await models.listed.watch(ctx)
          const row = listed.value.rows.find(
            (each) => each.provider === provider
          )
          await listed.stop()
          if (!row) throw forbidden("Provider not used here")
          return runtime.value.host.root(async (root) => {
            const ref = await asProvider(
              { workspace: PI_WORKSPACE, thing: provider },
              root
            )
            const { providerType, method } = ref.info.value
            const page = usagePage(providerType, method)
            if (page) return { name: row.name, windows: [], page }
            if (!metered(providerType, method))
              return { name: row.name, windows: [] }
            // Several pages share this question, so it outlives the one that
            // happened to ask it first.
            const windows = await cache.read(
              provider,
              () =>
                runtime.value.host.root(async (own) => {
                  const ref = await asProvider(
                    { workspace: PI_WORKSPACE, thing: provider },
                    own
                  )
                  // The host refreshes an expired sign-in, and refuses this for
                  // a provider set up with an address of its own.
                  const { auth } = await ref.authorize!({}, own)
                  if (!auth.apiKey || auth.baseUrl) {
                    note(
                      providerType,
                      auth.apiKey ? "own address" : "no sign-in"
                    )
                    return []
                  }
                  return askUsage(
                    providerType,
                    auth.apiKey,
                    AbortSignal.timeout(8000),
                    fetch,
                    (why) => note(providerType, why)
                  )
                }, BACKGROUND_CONTEXT),
              () => note(providerType, "could not ask")
            )
            return { name: row.name, windows }
          }, ctx)
        },
      }
    },
    {
      admit({ workspace }, principal, self) {
        const caller = callerOfPrincipal(principal)
        const { owner } = self.get(OwnerAccess, {
          callerKey: callerKeyOf(caller),
        })
        const answers = givesTo(self, workspace, caller)
        return self.derive([owner, answers], ([isOwner, given]) =>
          principal.kind === "person" &&
          isOwner &&
          Object.hasOwn(given, workspace)
            ? allow({})
            : deny("Usage requires the owner")
        )
      },
    }
  )
}
