import {
  contribute,
  type Context,
  type FacetHost,
  type PiRoamPrincipal,
  reportError,
  withTicks,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import { SessionModels } from "@earendil-works/pi-roam/v1/providers"
import { chord } from "@earendil-works/pi-roam/v1/worker"
import {
  againWhen,
  HarnessSettings,
  SessionSettings,
  thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness"
import { smith } from "../plugin.ts"
import { ContextKind } from "./contract.ts"
import { type Compaction, FIRST, policyFor } from "./levels.ts"

/**
 * The host's run settings: one compaction policy for each model in use, and a
 * turn for each follow-up, where Roam puts all that wait into one. Corrections
 * and the reports of subagents are steers, which still go in together.
 */
export function settingsFor(
  value: Compaction,
  windows: Readonly<Record<string, number>>
) {
  return {
    followUpMode: "one-at-a-time" as const,
    compaction: {
      ...policyFor(value, 0),
      modelOverrides: Object.fromEntries(
        Object.entries(windows).map(([model, size]) => [
          model,
          policyFor(value, size),
        ])
      ),
    },
  }
}
type Choice = { provider: string; model: string }

export function serveCompaction(host: FacetHost<PiRoamPrincipal>) {
  contribute(host, smith.id("compaction"), (self) => {
    const chosen = self.writable<Compaction>(FIRST)
    // Each model's context window, by the host's "provider/model" key.
    const windows = self.writable<Readonly<Record<string, number>>>({})
    const settings = self.registry(SessionSettings)
    self.contribute(
      HarnessSettings,
      self.derive([chosen, windows], ([value, sizes]) =>
        settingsFor(value, sizes)
      )
    )
    const inUse = () => {
      const now = settings.value
      if (!now?.known) return []
      const models = [
        now.model,
        ...Array.from(now.conversations.values(), (own) => own.model),
      ].filter((model) => !!model)
      return models.map(({ provider, model }) => ({ provider, model }))
    }
    // The size comes with the model's definition, which its provider's
    // configuration can change, so it is read again for each message.
    async function measure(workspace: WorkspaceId, ctx: Context) {
      const sizes = await Promise.all(
        inUse().map(async (choice) => {
          try {
            const size = await sizeOf(workspace, choice, ctx)
            return [`${choice.provider}/${choice.model}`, size] as const
          } catch (error) {
            // Not offered now, or a link down. The agent then compacts near
            // the model's limit, or by the size known before.
            if (!ctx.abortSignal?.aborted)
              reportError(`compaction: the size of ${choice.model}`, error, ctx)
          }
        })
      )
      const found = Object.fromEntries(sizes.filter((size) => !!size))
      const next = { ...windows.value, ...found }
      if (Object.entries(next).some(([key, n]) => windows.value[key] !== n))
        windows.set(next)
    }
    thingHarness(self, ContextKind, (things, objects) => {
      const nearest = things.at(-1)
      const use = nearest && withTicks(nearest.ref, "use")
      // None here, or hidden: the host's own behavior.
      const value = use?.values.value ?? FIRST
      if (
        value.automatic !== chosen.value.automatic ||
        value.compactAt !== chosen.value.compactAt
      )
        chosen.set({ ...value })
      const { workspace } = objects.here.info.value
      return {
        // An agent's first request waits for this, so its level applies to it.
        ready: (ctx) => measure(workspace, ctx),
        ...(use ? { again: againWhen([use.values], (now) => now) } : {}),
      }
    })
  })
}

async function sizeOf(
  workspace: WorkspaceId,
  { provider, model }: Choice,
  ctx: Context
) {
  const definition = await chord(async (call) => {
    const models = await call.get(SessionModels, { workspace, agents: "own" })
    return withTicks(models, "worker")?.definition(
      { provider, model } as never,
      call
    )
  }, ctx)
  const size = (definition as { contextWindow?: unknown } | undefined)
    ?.contextWindow
  if (typeof size !== "number") throw new Error("The model has no size")
  return size
}
