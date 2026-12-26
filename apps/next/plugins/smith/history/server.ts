import {
  type Ctx,
  type FacetHost,
  forbidden,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1"
import type { Location } from "@earendil-works/pi-roam/v1/harness"
import { admitOwner, ownerMachine } from "../machines/owner.ts"
import { History, messages } from "./contract.ts"
import { type Ask, parseDetail, parseLog, readGit } from "./git.ts"
import { userGit } from "./user-git.ts"

const denied = messages.message("denied")
const unavailable = messages.message("unavailable")

export function serveHistory(host: FacetHost<PiRoamPrincipal>) {
  const pending = new Set<string>()
  host.serve(
    History,
    ({ session }, principal, _admitted, self) => {
      const reach = ownerMachine(self, principal, session, {
        denied,
        unavailable,
      })
      async function read(at: Location, ctx: Ctx, ask?: Ask) {
        return readGit(await reach(at.machine, ctx), at.folder, ctx, ask)
      }
      async function repo(at: Location, ctx: Ctx) {
        return userGit(await reach(at.machine, ctx), at.folder, ctx)
      }
      return {
        status: async ({ at }, ctx) => (await repo(at, ctx)).status(),
        act: async ({ at, act }, ctx) => {
          // One at a time in a folder, whoever asks.
          const key = `${at.machine}\n${at.folder}`
          if (pending.has(key))
            throw forbidden("history: busy", {
              message: messages.message(
                "refused",
                "Another Git action is running here. Try again shortly."
              ),
            })
          pending.add(key)
          try {
            return await (await repo(at, ctx)).act(act)
          } finally {
            pending.delete(key)
          }
        },
        recent: async ({ at }, ctx) => parseLog((await read(at, ctx)).text),
        show: async ({ at, id }, ctx) =>
          parseDetail(await read(at, ctx, { id })),
        patch: ({ at, id, path, from }, ctx) =>
          read(at, ctx, { id, paths: from ? [from, path] : [path] }),
      }
    },
    {
      admit: ({ session }, principal, self) =>
        admitOwner(self, principal, session, denied),
    }
  )
}
