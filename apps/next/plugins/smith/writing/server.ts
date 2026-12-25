import {
  type Ctx,
  type FacetHost,
  invalid,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1"
import type { Location } from "@earendil-works/pi-roam/v1/harness"
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server"
import { machineRun } from "../github/run.ts"
import { admitOwner, ownerMachine } from "../machines/owner.ts"
import { messages, Writer, WriterWorker } from "./contract.ts"
import {
  commitPrompt,
  parsePullText,
  parseSubject,
  pullPrompt,
} from "./prompt.ts"

const denied = messages.message("denied")
const unavailable = messages.message("unavailable")
function refuse(why: string): never {
  throw invalid("args", "nothing written", {
    message: messages.message("refused", why),
  })
}

export function serveWriter(host: FacetHost<PiRoamPrincipal>) {
  host.serve(
    Writer,
    ({ session }, principal, _admitted, self) => {
      const reach = ownerMachine(self, principal, session, {
        denied,
        unavailable,
      })
      const runtime = self.registry(ServerRuntime)
      async function at({ machine, folder }: Location, ctx: Ctx) {
        const env = await reach(machine, ctx)
        const run = machineRun(env, folder, ctx)
        const top = (
          await run(["git", "rev-parse", "--show-toplevel"])
        ).out.replace(/\r?\n$/, "")
        if (!top) refuse("This folder is not in a Git repository.")
        return { env, top, run: machineRun(env, top, ctx) }
      }
      async function ask(prompt: string | undefined, ctx: Ctx) {
        if (!prompt) refuse("There is nothing to describe yet.")
        const { text, error } = await runtime.value.host.root(
          async (root) =>
            (await root.get(WriterWorker, { session })).complete(
              { prompt: prompt.toWellFormed(), tokens: 4000 },
              root
            ),
          ctx
        )
        if (!text.trim()) refuse(error || "The model answered nothing.")
        return text
      }
      return {
        async commit({ at: where, paths }, ctx) {
          const { env, top, run } = await at(where, ctx)
          const prompt = await commitPrompt(run, paths, async (path) => {
            const file = `${top}/${path}`
            const info = await env.fileInfo(file, ctx)
            if (!info.ok || info.value.kind !== "file") return
            if (info.value.size > 200_000) return
            const text = await env.readTextFile(file, ctx)
            return text.ok && !text.value.includes("\0")
              ? text.value.slice(0, 24_000)
              : undefined
          })
          return { title: parseSubject(await ask(prompt, ctx)) }
        },
        async pull({ at: where, base }, ctx) {
          const { run } = await at(where, ctx)
          return parsePullText(await ask(await pullPrompt(run, base), ctx))
        },
      }
    },
    {
      admit: ({ session }, principal, self) =>
        admitOwner(self, principal, session, denied),
    }
  )
}
