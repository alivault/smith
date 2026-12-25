import {
  allow,
  deny,
  type FacetHost,
  forbidden,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1"
import {
  callerKey,
  callerOfPrincipal,
  OwnerAccess,
  ServerRuntime,
  SessionAccess,
} from "@earendil-works/pi-roam/v1/server"
import { placeAccess } from "@earendil-works/pi-roam/v1/server/files"
import { JobPane, JobWorker } from "./contract.ts"

// Logs may contain secrets. Require machine Use even for the read-only view.
export function access(
  owner: boolean,
  ticks: readonly string[] | undefined,
  machine: string
) {
  if (!owner || machine !== "use" || !ticks?.includes("read")) return "none"
  return ticks.includes("send") && ticks.includes("stop") ? "stop" : "read"
}
const full = allow({ canStop: true }),
  read = allow({ canStop: false })
const reason =
  "Jobs require an owner with session Read and machine Use. Stopping also requires Send and Stop."
export function serveJobPane(host: FacetHost<PiRoamPrincipal>) {
  host.serve(
    JobPane,
    (scope, principal, admitted, self) => {
      if (principal.kind !== "person") throw forbidden(reason)
      const runtime = self.registry(ServerRuntime)
      const { session, machine } = scope
      const key = { callerKey: callerKey(principal) }
      const { owner } = self.get(OwnerAccess, key)
      const { answer } = self.get(SessionAccess, { session, ...key })
      const reach = placeAccess(
        { workspace: session, machine },
        callerOfPrincipal(principal),
        self
      )
      const check = (stop = false) => {
        const granted = access(
          owner.value,
          answer.value?.ticks,
          reach.value.kind
        )
        if (
          granted === "none" ||
          (stop && (!admitted.canStop || granted !== "stop"))
        )
          throw forbidden(reason)
        return admitted.canStop && granted === "stop"
      }
      return {
        list: async (_, ctx) => {
          check()
          const rows = await runtime.value.host.root(
            async (root) => (await root.get(JobWorker, scope)).list({}, root),
            ctx
          )
          return { rows, canStop: check() }
        },
        stop: async (args, ctx) => {
          check(true)
          return runtime.value.host.root(async (root) => {
            const worker = await root.get(JobWorker, scope)
            ctx.abortSignal?.throwIfAborted()
            check(true)
            return worker.stop(args, root)
          }, ctx)
        },
      }
    },
    {
      admit({ session, machine }, principal, self) {
        const key = { callerKey: callerKey(principal) }
        const { owner } = self.get(OwnerAccess, key)
        const { answer } = self.get(SessionAccess, { session, ...key })
        const reach = placeAccess(
          { workspace: session, machine },
          callerOfPrincipal(principal),
          self
        )
        return self.derive([owner, answer, reach], ([isOwner, given, on]) => {
          const level = access(isOwner, given?.ticks, on.kind)
          if (principal.kind !== "person" || level === "none")
            return deny(reason)
          return level === "stop" ? full : read
        })
      },
    }
  )
}
