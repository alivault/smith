import {
  type Ctx,
  type FacetHost,
  idOf,
  type PiRoamPrincipal,
  ThingsList,
  type WorkspaceId,
  withTicks,
} from "@earendil-works/pi-roam/v1"
import { thingServer } from "@earendil-works/pi-roam/v1/server"
import { smith } from "../plugin.ts"
import { LimitsKind, Values } from "./contract.ts"
import { FIRST, type Limits } from "./values.ts"

const Stored = smith.thingValue(LimitsKind, "limits-values", {
  version: 1,
  schema: Values,
  empty: FIRST,
})

export function serveLimits(host: FacetHost<PiRoamPrincipal>) {
  thingServer(host, LimitsKind, {
    values: [Stored],
    implement: ({ thing, self }) => {
      const value = Stored.at(self, thing)
      return {
        values: () => value.value,
        change: async (change, ctx) => {
          let written: Limits = FIRST
          await value.update((now) => {
            now.subagents = change.subagents ?? now.subagents
            now.copy = [...(change.copy ?? now.copy)]
            written = { subagents: now.subagents, copy: [...now.copy] }
            return now
          }, ctx)
          return written
        },
      }
    },
    making: async ({ thing, input }, ctx) => {
      await Stored.start(thing, { ...FIRST, ...input }, ctx)
    },
  })
}

/** What applies at a place, read as the server. Hidden there: no copying. */
export async function limitsAt(
  workspace: WorkspaceId,
  ctx: Ctx<PiRoamPrincipal>
): Promise<Limits> {
  const things = await ctx.get(ThingsList, {
    workspace,
    kind: LimitsKind.name,
    from: "",
  })
  const watch = await things.list.watch(ctx)
  const row = watch.value.rows.findLast((each) => !each.hidden)
  await watch.stop()
  const thing = row && idOf(LimitsKind, row)
  if (!thing) return { subagents: 0, copy: [] }
  const ref = await ctx.get(LimitsKind.contract, { workspace, thing })
  return withTicks(ref, "read")!.values.value
}
