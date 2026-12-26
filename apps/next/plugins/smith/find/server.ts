import {
  allow,
  deny,
  type FacetHost,
  forbidden,
  type PiRoamPrincipal,
  withTicks,
} from "@earendil-works/pi-roam/v1"
import { callerOfPrincipal, givesTo } from "@earendil-works/pi-roam/v1/server"
import { AgentConversation } from "@earendil-works/pi-roam/v1/sessions"
import { Find } from "./contract.ts"
import { scan } from "./scan.ts"

const present = allow({})
const denied = deny("find: a person who reads this conversation")

export function serveFind(host: FacetHost<PiRoamPrincipal>) {
  host.serve(
    Find,
    ({ session, conversation }) => ({
      // Reads as the caller, so what they may not read is not found either.
      search: async ({ query, before }, ctx) => {
        if (ctx.principal?.kind !== "person" || !query.trim())
          throw forbidden("find: refused")
        const ref = await ctx.get(AgentConversation, { session, conversation })
        try {
          return await scan(
            (page) => {
              const read = withTicks(ref, "read")
              if (!read) throw forbidden("find: refused")
              return read.entries(page, ctx)
            },
            query,
            before
          )
        } finally {
          ref.release()
        }
      },
    }),
    {
      admit: ({ session }, principal, self) => {
        const answers = givesTo(self, session, callerOfPrincipal(principal))
        return self.derive([answers], ([given]) =>
          principal.kind === "person" && Object.hasOwn(given, session)
            ? present
            : denied
        )
      },
    }
  )
}
