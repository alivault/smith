import {
  type Ctx,
  type FacetHost,
  forbidden,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1"
import type { Location } from "@earendil-works/pi-roam/v1/harness"
import { admitOwner, ownerMachine } from "../machines/owner.ts"
import { History, messages } from "./contract.ts"
import {
  type Ask,
  finds,
  parseDetail,
  parseLog,
  parseWeb,
  readGit,
} from "./git.ts"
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
      async function read(at: Location, ctx: Ctx, ask: Ask) {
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
        log: async ({ at, count, find }, ctx) => {
          // One more than asked says whether there are more.
          const asks: Ask[] = find
            ? finds(find, count + 1)
            : [{ count: count + 1 }]
          const hash = find && /^[0-9a-f]{4,64}$/i.test(find)
          const [local, remote, whole, ...logs] = await Promise.all([
            read(at, ctx, "local"),
            read(at, ctx, "remote"),
            // Its hash alone is too short a word for Git's own search.
            hash ? read(at, ctx, { count: 5000 }) : undefined,
            ...asks.map((ask) => read(at, ctx, ask)),
          ])
          const found = new Map(
            [
              ...(whole
                ? parseLog(whole.text).filter((each) =>
                    each.id.startsWith(find!.toLowerCase())
                  )
                : []),
              ...logs.flatMap((each) => parseLog(each.text)),
            ].map((each) => [each.id, each])
          )
          const all = [...found.values()]
          if (find) all.sort((a, b) => b.at - a.at)
          const mine = new Set(local.text.split("\n"))
          const web = parseWeb(remote.text)
          return {
            commits: all.slice(0, count).map((each) => ({
              ...each,
              local: mine.has(each.id),
            })),
            more: all.length > count,
            remote: remote.text.trim() !== "",
            ...(web ? { web } : {}),
          }
        },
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
