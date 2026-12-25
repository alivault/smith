import {
  allow,
  deny,
  forbidden,
  type FacetHost,
  type PiRoamPrincipal,
  type Ctx,
} from "@earendil-works/pi-roam/v1"
import {
  callerKey,
  OwnerAccess,
  SessionAccess,
  ServerRuntime,
} from "@earendil-works/pi-roam/v1/server"
import { TimerPane, TimerWorker } from "./contract.ts"

const reason =
  "Timers require owner and Read. Cancelling requires Send and Stop."
export function serveTimerPane(host: FacetHost<PiRoamPrincipal>) {
  host.serve(
    TimerPane,
    (scope, principal, _admitted, self) => {
      const runtime = self.registry(ServerRuntime)
      const key = { callerKey: callerKey(principal) }
      const { owner } = self.get(OwnerAccess, key)
      const { answer } = self.get(SessionAccess, {
        session: scope.session,
        ...key,
      })
      function check(ctx: Ctx<PiRoamPrincipal>, cancel = false) {
        ctx.abortSignal?.throwIfAborted()
        const caller = ctx.principal,
          ticks = answer.value?.ticks
        if (
          principal.kind !== "person" ||
          caller?.kind !== "person" ||
          caller.person !== principal.person ||
          !caller.signIn ||
          !owner.value ||
          !ticks?.includes("read")
        )
          throw forbidden(reason)
        const can = ticks.includes("send") && ticks.includes("stop")
        if (cancel && !can) throw forbidden(reason)
        return can
      }
      return {
        list: async (_, ctx) => {
          check(ctx)
          const rows = await runtime.value.host.root(async (root) => {
            const worker = await root.get(TimerWorker, scope)
            check(ctx)
            return worker.list({}, root)
          }, ctx)
          return { rows, canCancel: check(ctx) }
        },
        cancel: async (args, ctx) => {
          check(ctx, true)
          return runtime.value.host.root(async (root) => {
            const worker = await root.get(TimerWorker, scope)
            check(ctx, true)
            return worker.cancel(args, root)
          }, ctx)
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
            : deny(reason)
        )
      },
    }
  )
}
