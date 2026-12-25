import {
  allow,
  type Ctx,
  deny,
  type FacetHost,
  forbidden,
  invalid,
  type PiRoamPrincipal,
  sessionOf,
  until,
  withTicks,
  Workspace,
} from "@earendil-works/pi-roam/v1"
import {
  callerKey,
  OwnerAccess,
  ServerRuntime,
  SessionAccess,
} from "@earendil-works/pi-roam/v1/server"
import * as sessions from "@earendil-works/pi-roam/v1/sessions"
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { Branches, BranchWorker } from "./contract.ts"
import { mayBranch, Switches } from "./guards.ts"
import { Profile } from "../profiles/contract.ts"

const denied = () =>
  forbidden("branches: requires an owner with Read, Send and Configure")
const stale = () =>
  invalid(
    "args",
    "branches: session changed or busy; refresh before trying again"
  )
const available = () => Reflect.get(sessions, "SMITH_EXPECTED_MAIN") === true

export function serveBranches(host: FacetHost<PiRoamPrincipal>) {
  const switches = new Switches()
  host.serve(
    Branches,
    ({ session }, principal, _admitted, self) => {
      if (principal.kind !== "person") throw denied()
      const { person } = principal
      const runtime = self.registry(ServerRuntime)
      const key = { callerKey: callerKey(principal) }
      const owner = self.get(OwnerAccess, key).owner
      const access = self.get(SessionAccess, { session, ...key }).answer
      function authorized() {
        const answer = access.value
        if (!answer || !mayBranch(owner.value, answer.ticks)) throw denied()
        return answer.agentThing
      }
      type Call = Ctx<PiRoamPrincipal>
      type Move = { main: ConversationKey; head: number } & (
        | { entry: number; after: boolean }
        | { conversation: ConversationKey }
      )
      function move(args: Move, ctx: Call) {
        return switches.run(
          session,
          async () => {
            // Stock setMain has no compare-and-set. Never silently downgrade.
            if (!available()) throw stale()
            const thing = authorized()
            const agent = await ctx.get(sessions.AgentKind.contract, {
              workspace: session,
              thing,
            })
            try {
              if (
                (await until(agent.main, (v) => v !== undefined, ctx)) !==
                args.main
              )
                throw stale()
              const result = await runtime.value.host.root(async (root) => {
                const worker = await root.get(BranchWorker, { session })
                const target =
                  "entry" in args
                    ? await worker.prepare({ ...args, person }, root)
                    : { conversation: args.conversation, text: "" }
                // Recheck both branches after the creation commit. A failed activation
                // leaves the original and the new branch intact in the worker's index.
                await worker.check(
                  {
                    main: args.main,
                    head: args.head,
                    conversation: target.conversation,
                  },
                  root
                )
                return target
              }, ctx)
              if (authorized() !== thing || agent.main.value !== args.main)
                throw stale()
              // Use the caller's own Configure access, not the server's. CAS protects
              // against another switch. Native sends are a separate worker transaction:
              // a racing send stays on its addressed branch, never discarded or replayed.
              const change = {
                conversation: result.conversation,
                expectedMain: args.main,
              }
              if (!agent.setMain) throw denied()
              await agent.setMain(change, ctx)
              return result
            } finally {
              agent.release()
            }
          },
          stale
        )
      }
      return {
        list: async (args, ctx) => {
          authorized()
          const result = await runtime.value.host.root(
            async (root) =>
              (await root.get(BranchWorker, { session })).list(
                { ...args, person },
                root
              ),
            ctx
          )
          authorized()
          return { ...result, busy: result.busy || !available() }
        },
        edit: (args, ctx) => move({ ...args, after: false }, ctx),
        fork: async (args, ctx) => ({
          conversation: (await move({ ...args, after: true }, ctx))
            .conversation,
        }),
        clone: (position, ctx) =>
          switches.run(
            session,
            async () => {
              const thing = authorized()
              const source = await ctx.get(Workspace, { workspace: session })
              const { name, parent } = await until(
                source.info,
                (info) => info !== undefined,
                ctx
              )
              if (!parent) throw denied()
              const place = await ctx.get(Workspace, { workspace: parent })
              const make = withTicks(place, "make")
              const move = withTicks(place, "move")
              if (!make || !move) throw denied()
              const agent = await ctx.get(sessions.AgentKind.contract, {
                workspace: session,
                thing,
              })
              const own = (
                await until(agent.settings, () => true, ctx)
              ).rows.find((each) => each.conversation === position.main)
              const model =
                own?.model ?? (await until(agent.model, () => true, ctx))
              const location =
                own?.location ?? (await until(agent.location, () => true, ctx))
              const made = await make.makeWorkspace(
                {
                  kind: sessions.SessionWorkspace.name,
                  name: `Copy of ${name}`.slice(0, 100),
                  input: {
                    // Its people are not the copy's. Whoever makes it shares it.
                    shared: false,
                    ...(model ? { model } : {}),
                    ...(location
                      ? { location: { kind: "folder", location } }
                      : {}),
                  },
                },
                ctx
              )
              try {
                await runtime.value.host.root(async (root) => {
                  const target = { session: sessionOf(made.workspace) }
                  const from = await root.get(BranchWorker, { session })
                  // As restricted as the original, before it can do anything.
                  const { assignment } = await (
                    await root.get(Profile, { session })
                  ).assignment({}, root)
                  if (assignment)
                    await (
                      await root.get(Profile, target)
                    ).bind(assignment, root)
                  const to = await root.get(BranchWorker, target)
                  let after = 0
                  for (;;) {
                    const page = await from.copy({ ...position, after }, root)
                    await to.paste(
                      { entries: page.entries, done: page.done },
                      root
                    )
                    if (page.done) return
                    after = page.last
                  }
                }, ctx)
                if (authorized() !== thing) throw stale()
              } catch (error) {
                // Half a conversation is worse than none.
                await move
                  .removeWorkspace({ workspace: made.workspace }, ctx)
                  .catch(() => {})
                throw error
              }
              return { workspace: made.workspace }
            },
            stale
          ),
        restore: async (args, ctx) => ({
          conversation: (await move(args, ctx)).conversation,
        }),
      }
    },
    {
      admit({ session }, principal, self) {
        const key = { callerKey: callerKey(principal) }
        const { owner } = self.get(OwnerAccess, key)
        const { answer } = self.get(SessionAccess, { session, ...key })
        return self.derive([owner, answer], ([isOwner, access]) =>
          principal.kind === "person" && mayBranch(isOwner, access?.ticks)
            ? allow({})
            : deny("branches: not authorized")
        )
      },
    }
  )
}
