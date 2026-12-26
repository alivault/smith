import {
  allow,
  deny,
  type FacetHost,
  forbidden,
  type Context,
  type Reference,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1"
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments"
import {
  callerKey,
  callerOfPrincipal,
  OneThing,
  OwnerAccess,
  ServerRuntime,
  SessionAccess,
} from "@earendil-works/pi-roam/v1/server"
import { placeAccess } from "@earendil-works/pi-roam/v1/server/files"
import { BrowserPane, BrowserWorker } from "./contract.ts"

const reason =
  "This browser is for the owner, in a session they may read and with use of This device."
export function mayView(
  owner: boolean,
  ticks: readonly string[] | undefined,
  reach: string,
  local: boolean
) {
  return owner && !!ticks?.includes("read") && reach === "use" && local
}
type Asked = Context & { principal?: PiRoamPrincipal | undefined }

export function serveBrowserView(host: FacetHost<PiRoamPrincipal>) {
  host.serve(
    BrowserPane,
    (scope, principal, _admitted, self) => {
      if (principal.kind !== "person") throw forbidden(reason)
      const runtime = self.registry(ServerRuntime)
      const { session, machine } = scope
      const { person } = principal
      const key = { callerKey: callerKey(principal) }
      const { owner } = self.get(OwnerAccess, key)
      const { answer } = self.get(SessionAccess, { session, ...key })
      const device = self.get(OneThing, { kind: ThisDevice.name })
      const reach = placeAccess(
        { workspace: session, machine },
        callerOfPrincipal(principal),
        self
      )
      function check(caller: Asked["principal"], send = false) {
        const ticks = answer.value?.ticks
        if (
          caller?.kind !== "person" ||
          caller.person !== person ||
          !mayView(
            owner.value,
            ticks,
            reach.value.kind,
            machine === device.thing.value
          ) ||
          (send && !ticks?.includes("send"))
        )
          throw forbidden(reason)
      }
      async function ask<T>(
        ctx: Asked,
        send: boolean,
        call: (
          worker: Reference<typeof BrowserWorker>,
          root: Context
        ) => Promise<T>
      ) {
        const caller = ctx.principal
        check(caller, send)
        const answer = await runtime.value.host.root(async (root) => {
          const worker = await root.get(BrowserWorker, scope)
          ctx.abortSignal?.throwIfAborted()
          check(caller, send)
          return call(worker, root)
        }, ctx)
        // They may have lost access while they waited.
        check(caller, send)
        return answer
      }
      return {
        next: (seen, ctx) =>
          ask(ctx, false, (worker, root) => worker.next(seen, root)),
        act: (input, ctx) =>
          ask(ctx, true, (worker, root) => worker.act(input, root)),
        copy: (input, ctx) =>
          ask(ctx, true, (worker, root) => worker.copy(input, root)),
      }
    },
    {
      admit({ session, machine }, principal, self) {
        const key = { callerKey: callerKey(principal) }
        const { owner } = self.get(OwnerAccess, key)
        const { answer } = self.get(SessionAccess, { session, ...key })
        const device = self.get(OneThing, { kind: ThisDevice.name })
        const reach = placeAccess(
          { workspace: session, machine },
          callerOfPrincipal(principal),
          self
        )
        return self.derive(
          [owner, answer, reach, device.thing],
          ([isOwner, given, on, local]) =>
            principal.kind === "person" &&
            mayView(isOwner, given?.ticks, on.kind, machine === local)
              ? allow({})
              : deny(reason)
        )
      },
    }
  )
}
