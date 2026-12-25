import {
  allow,
  until,
  deny,
  type FacetHost,
  forbidden,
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
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in"
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions"
import { BrowserPane, BrowserWorker, validControl } from "./contract.ts"

const reason =
  "Viewing the agent browser requires owner, session Read and Use on This device."
export function mayView(
  owner: boolean,
  ticks: readonly string[] | undefined,
  reach: string,
  local: boolean
) {
  return owner && !!ticks?.includes("read") && reach === "use" && local
}
const blocked = () =>
  forbidden(
    "Browser control requires a signed-in owner with Read, Send, Stop and local Use on the current main conversation."
  )
export function serveBrowserView(host: FacetHost<PiRoamPrincipal>) {
  host.serve(
    BrowserPane,
    (scope, principal, _admitted, self) => {
      if (principal.kind !== "person") throw forbidden(reason)
      const runtime = self.registry(ServerRuntime)
      const signs = self.get(SignIns, {})
      const { session, machine } = scope
      const key = { callerKey: callerKey(principal) }
      const { owner } = self.get(OwnerAccess, key)
      const { answer } = self.get(SessionAccess, { session, ...key })
      const device = self.get(OneThing, { kind: ThisDevice.name })
      const reach = placeAccess(
        { workspace: session, machine },
        callerOfPrincipal(principal),
        self
      )
      function check() {
        if (
          !mayView(
            owner.value,
            answer.value?.ticks,
            reach.value.kind,
            machine === device.thing.value
          )
        )
          throw forbidden(reason)
      }
      return {
        async control(request, ctx) {
          // Person objects can be shared across browser logins. Only trust the
          // sign-in on this call, and never accept an identity from the pane.
          const caller = ctx.principal
          if (
            caller?.kind !== "person" ||
            caller.person !== principal.person ||
            !caller.signIn ||
            !validControl(request)
          )
            throw blocked()
          const { person, signIn } = caller
          function authorize() {
            ctx.abortSignal?.throwIfAborted()
            check()
            const access = answer.value
            if (
              !access?.ticks.includes("send") ||
              !access.ticks.includes("stop")
            )
              throw blocked()
            return access.agentThing
          }
          const thing = authorize()
          const agent = await ctx.get(AgentKind.contract, {
            workspace: session,
            thing,
          })
          const current = () => {
            if (
              authorize() !== thing ||
              agent.state.value.kind !== "live" ||
              agent.main.value !== scope.conversation
            )
              throw blocked()
          }
          try {
            await until(agent.main, (v) => v !== undefined, ctx)
            current()
            await runtime.value.host.root(async (root) => {
              const worker = await root.get(BrowserWorker, scope)
              current()
              let after: string | undefined
              do {
                const page = await signs.rows.ofPersonByLastUse.page(
                  { person },
                  100,
                  ctx,
                  after === undefined ? {} : { after }
                )
                current()
                if (
                  page.items.some(
                    (row) =>
                      row.kind === "browser" &&
                      row.signIn === signIn &&
                      row.principal.kind === "person" &&
                      row.principal.person === person &&
                      row.principal.signIn === signIn
                  )
                ) {
                  return worker.control({ request, signIn }, root)
                }
                after = page.next
              } while (after !== undefined)
              throw blocked()
            }, ctx)
            current()
            return null
          } finally {
            agent.release()
          }
        },
        async capture(request, ctx) {
          if (
            ctx.principal?.kind !== "person" ||
            ctx.principal.person !== principal.person ||
            !ctx.principal.signIn
          )
            throw forbidden(reason)
          check()
          const frame = await runtime.value.host.root(async (root) => {
            const worker = await root.get(BrowserWorker, scope)
            ctx.abortSignal?.throwIfAborted()
            check()
            return worker.capture(request, root)
          }, ctx)
          ctx.abortSignal?.throwIfAborted()
          check()
          return frame
        },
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
