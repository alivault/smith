import {
  forbidden,
  until,
  type FacetHost,
  type PiRoamPrincipal,
  type Context,
} from "@earendil-works/pi-roam/v1"
import {
  admitOwner,
  callerKey,
  SessionAccess,
  People,
  ServerRuntime,
} from "@earendil-works/pi-roam/v1/server"
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in"
import { AgentKind } from "@earendil-works/pi-roam/v1/sessions"
import { Archive, labels } from "./contract.ts"
import { attached, sessions, messages } from "./config.mjs"

export function serveArchive(host: FacetHost<PiRoamPrincipal>) {
  host.serve(
    Archive,
    (_args, _principal, _admitted, self) => {
      const runtime = self.registry(ServerRuntime)
      const people = self.get(People, {})
      const signs = self.get(SignIns, {})
      // Admission follows the owner flag. Recheck the particular calling browser
      // for every request; Roam shares object instances across a person's logins.
      async function authorize(
        caller: PiRoamPrincipal | undefined,
        ctx: Context
      ) {
        if (caller?.kind === "person" && caller.signIn) {
          const { person } = await people.owner({}, ctx)
          if (caller.person === person) {
            let after: string | undefined
            do {
              const page = await signs.rows.ofPersonByLastUse.page(
                { person },
                100,
                ctx,
                after === undefined ? {} : { after }
              )
              if (
                page.items.some(
                  (row) =>
                    row.kind === "browser" &&
                    row.signIn === caller.signIn &&
                    row.principal.kind === "person" &&
                    row.principal.person === person &&
                    row.principal.signIn === caller.signIn
                )
              ) {
                ctx.abortSignal?.throwIfAborted()
                return runtime.value.dataDir
              }
              after = page.next
            } while (after !== undefined)
          }
        }
        throw forbidden("archive: owner browser required", {
          message: labels.message("denied"),
        })
      }
      return {
        // Read-only eligibility check on confirmation. No conversation
        // submission methods or browser-provided text on this contract.
        async verify({ session, conversation, version }, ctx) {
          const caller = ctx.principal
          if (caller?.kind !== "person" || !caller.signIn) return false
          const access = await ctx.get(SessionAccess, {
            session,
            callerKey: callerKey(caller),
          })
          try {
            const answer = await until(
              access.answer,
              (v) => v !== undefined,
              ctx
            )
            if (
              !answer?.ticks.includes("send") ||
              !answer.ticks.includes("read")
            )
              return false
            const agent = await ctx.get(AgentKind.contract, {
              workspace: session,
              thing: answer.agentThing,
            })
            try {
              if (
                (await until(agent.main, (v) => v !== undefined, ctx)) !==
                conversation
              )
                return false
              const dir = await authorize(caller, ctx)
              const now = access.answer.value
              return (
                now?.agentThing === answer.agentThing &&
                now.ticks.includes("read") &&
                now.ticks.includes("send") &&
                agent.main.value === conversation &&
                attached(dir, version)
              )
            } finally {
              agent.release()
            }
          } finally {
            access.release()
          }
        },
        async sessions(args, ctx) {
          const dir = await authorize(ctx.principal, ctx)
          // Never forward SQLite diagnostics, raw records or local paths.
          try {
            return sessions(dir, args)
          } catch {
            return null
          }
        },
        async messages(args, ctx) {
          const dir = await authorize(ctx.principal, ctx)
          try {
            return messages(dir, args)
          } catch {
            return null
          }
        },
      }
    },
    { admit: admitOwner }
  )
}
