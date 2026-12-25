import {
  allow,
  deny,
  forbidden,
  type FacetHost,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1"
import {
  callerKey,
  OwnerAccess,
  SessionAccess,
  ServerRuntime,
} from "@earendil-works/pi-roam/v1/server"
import { Profile, ProfileInfo } from "./contract.ts"
// Read only the label, never the binding path or machine. The bind capability
// stays exclusively inside the owner-created session flow.
export function serveProfileInfo(host: FacetHost<PiRoamPrincipal>) {
  host.serve(
    ProfileInfo,
    ({ session }, principal, _admitted, self) => {
      const runtime = self.registry(ServerRuntime)
      return {
        inspect: async (_, ctx) => {
          if (
            principal.kind !== "person" ||
            ctx.principal?.kind !== "person" ||
            !ctx.principal.signIn
          )
            throw forbidden("Owner sign-in required")
          return runtime.value.host.root(
            async (root) =>
              (await root.get(Profile, { session })).inspect({}, root),
            ctx
          )
        },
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
            : deny("Profile requires owner and Read")
        )
      },
    }
  )
}
