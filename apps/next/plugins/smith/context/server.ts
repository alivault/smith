import type { FacetHost, PiRoamPrincipal } from "@earendil-works/pi-roam/v1"
import { thingServer } from "@earendil-works/pi-roam/v1/server"
import { smith } from "../plugin.ts"
import { ContextKind, Values } from "./contract.ts"
import { FIRST } from "./levels.ts"

const Stored = smith.thingValue(ContextKind, "context-values", {
  version: 1,
  schema: Values,
  empty: FIRST,
})

export function serveContext(host: FacetHost<PiRoamPrincipal>) {
  thingServer(host, ContextKind, {
    values: [Stored],
    implement: ({ thing, self }) => {
      const value = Stored.at(self, thing)
      return {
        values: () => value.value,
        change: async (change, ctx) => {
          let written = FIRST
          await value.update((now) => {
            now.automatic = change.automatic ?? now.automatic
            now.compactAt = change.compactAt ?? now.compactAt
            written = { ...now }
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
