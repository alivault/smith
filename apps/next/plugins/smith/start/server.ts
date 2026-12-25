import { hosts } from "../profiles/research.ts"
import { realpath } from "node:fs/promises"
import { isAbsolute } from "node:path"
import {
  type FacetHost,
  type PiRoamPrincipal,
  forbidden,
  Workspace,
  sessionOf,
  withTicks,
} from "@earendil-works/pi-roam/v1"
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments"
import {
  admitOwner,
  callerOfPrincipal,
  OneThing,
  OwnerAccess,
  callerKey,
  ServerRuntime,
  Things,
} from "@earendil-works/pi-roam/v1/server"
import { placeReachNow } from "@earendil-works/pi-roam/v1/server/files"
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions"
import { selection } from "../profiles/selection.ts"
import { readProfiles } from "../profiles/custom/file.ts"
import { Profile } from "../profiles/contract.ts"
import { limitsAt } from "../limits/server.ts"
import { Options } from "./contract.ts"
import { createWorktree } from "./worktrees.mjs"

export function serveStart(host: FacetHost<PiRoamPrincipal>) {
  host.serve(
    Options,
    ({ workspace }, principal, _admitted, self) => {
      const runtime = self.registry(ServerRuntime)
      const device = self.get(OneThing, { kind: ThisDevice.name })
      const things = self.get(Things, {})
      const owner = self.get(OwnerAccess, { callerKey: callerKey(principal) })
      return {
        presets: async (_, ctx) => {
          if (
            !owner.owner.value ||
            ctx.principal?.kind !== "person" ||
            !ctx.principal.signIn
          )
            throw forbidden("Owner required")
          let web = false
          try {
            web = hosts(runtime.value.dataDir).size > 0
          } catch {
            /* Absent or invalid settings never enable networking. */
          }
          return {
            web,
            presets: readProfiles(runtime.value.dataDir).map(
              ({ name, base }) => ({
                name,
                base,
              })
            ),
          }
        },
        create: async (args, ctx) => {
          const { machine, folder } = args.location
          if (
            principal.kind !== "person" ||
            ctx.principal?.kind !== "person" ||
            principal.person !== ctx.principal.person ||
            !ctx.principal.signIn ||
            !isAbsolute(folder)
          )
            throw forbidden("Choose a local folder you can use")
          const place = await ctx.get(Workspace, { workspace })
          const requireAccess = async () => {
            const access = await placeReachNow(
              things,
              { workspace, machine },
              callerOfPrincipal(principal),
              ctx
            )
            const make = withTicks(place, "make")
            ctx.abortSignal?.throwIfAborted()
            if (
              !owner.owner.value ||
              machine !== device.thing.value ||
              access.kind !== "use" ||
              !make ||
              place.state.value.kind !== "live"
            )
              throw forbidden("Local machine Use and session creation required")
            return make
          }
          await requireAccess()
          const choice =
            args.profile === "full"
              ? undefined
              : selection(runtime.value.dataDir, args.profile)
          const source = await realpath(folder)
          const { copy } = args.worktree
            ? await runtime.value.host.root(
                (root) => limitsAt(workspace, root),
                ctx
              )
            : { copy: [] }
          const cwd = args.worktree
            ? (
                await createWorktree(
                  source,
                  "agent",
                  runtime.value.dataDir,
                  async () => {
                    await requireAccess()
                  },
                  copy
                )
              ).folder
            : source
          const location = { machine, folder: cwd }
          // Use the person's normal workspace creation checks, including inherited
          // privacy. Keep custom profiles private while locking the worker. The composer only hands over its draft after the bind succeeds.
          const make = await requireAccess()
          const made = await make.makeWorkspace(
            {
              kind: SessionWorkspace.name,
              name: "New agent",
              input: {
                model: args.model,
                nameFromFirstMessage: true,
                location: { kind: "folder", location },
                ...(args.private || args.profile !== "full"
                  ? { shared: false }
                  : {}),
              },
            },
            ctx
          )
          if (choice)
            await runtime.value.host.root(async (root) => {
              const gate = await root.get(Profile, {
                session: sessionOf(made.workspace),
              })
              await gate.bind({ ...choice, ...location }, root)
            }, ctx)
          return { workspace: made.workspace }
        },
      }
    },
    { admit: admitOwner }
  )
}
