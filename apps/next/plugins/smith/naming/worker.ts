import { existsSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  contribute,
  type Context,
  type FacetHost,
  type PiRoamPrincipal,
  reportError,
  until,
  withAbortSignal,
  withTicks,
  Workspace,
} from "@earendil-works/pi-roam/v1"
import {
  conversationId,
  inputAuthor,
  saidParts,
} from "@earendil-works/pi-roam/v1/harness"
import {
  type Conversation,
  type EntryRecord,
  WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker"
import {
  SessionHarness,
  SessionSettings,
} from "@earendil-works/pi-roam/v1/worker/harness"
import { TypedModels } from "@earendil-works/pi-roam/v1/worker/providers"
import { smith } from "../plugin.ts"
import { askModel } from "../writing/worker.ts"
import {
  cleanupCandidate,
  heuristicAgentName,
  namePrompt,
  roamName,
} from "./name.ts"

/** What a session without words in its first message keeps (start, control). */
const standIns = ["New agent", "New session", "Session"]

type Said = { text: string; images: number }
/** The first message, whoever sent it. */
async function firstSaid(talk: Conversation, ctx: Context) {
  type Cursor = Parameters<Conversation["entries"]>[2]
  let cursor: Cursor
  do {
    const page = await talk.entries({ order: "ascending" }, 20, cursor, ctx)
    const found = page.items.find((entry) => inputAuthor(entry) !== undefined)
    if (found) return said(found)
    cursor = page.next
  } while (cursor !== undefined)
}
function said(entry: EntryRecord): Said {
  const content = entry.model?.[0]?.content
  if (!content || typeof content === "string") return { text: "", images: 0 }
  const parts = saidParts<{ type: string; text?: string }>(content, entry)
  return {
    text: parts[0]?.text ?? "",
    images: content.filter((part) => part.type === "image").length,
  }
}
/** The first message, now or once there is one. */
async function waitForFirst(talk: Conversation, ctx: Context) {
  const watch = await talk.watch(ctx)
  try {
    return (
      (await firstSaid(talk, ctx)) ??
      (await new Promise<Said>((resolve, reject) => {
        watch.start(async () => {
          try {
            const first = await firstSaid(talk, ctx)
            if (first) resolve(first)
          } catch (error) {
            reject(error)
          }
        })
        void watch.closed.then(() => reject(new Error("The agent closed")))
      }))
    )
  } finally {
    void watch.stop()
  }
}

/**
 * Names a session from its first message, as Smith does. Roam gives it the
 * message's own words first. Only a session that still has those gets a short
 * name, and then the model's, so a name that someone chose always stays.
 */
export function serveNames(host: FacetHost<PiRoamPrincipal>) {
  contribute(host, smith.id("names"), (self) => {
    const runtime = self.registry(WorkerRuntime)
    const harness = self.registry(SessionHarness)
    const settings = self.registry(SessionSettings)
    const typed = self.registry(TypedModels)
    self.onLive(async (ctx) => {
      const { dir, session } = runtime.value
      // Once for each session. A name that did not work out is not tried again.
      const done = join(dir, "smith-named")
      if (existsSync(done)) return
      const open = await until(harness, (v) => !!v && !v.closing, ctx)
      const known = await until(settings, (v) => v?.known === true, ctx)
      if (!open || !known?.known) return
      await open.ready(ctx)
      const id = conversationId(known.main)
      const talk = await open.durable.conversation(id, ctx)
      if (!talk) return
      const { text, images } = await waitForFirst(talk, ctx)
      const place = await ctx.get(Workspace, { workspace: session })
      try {
        const given = roamName(text)
        const own = (name: string) =>
          given ? name === given : standIns.includes(name)
        const soon = withAbortSignal(AbortSignal.timeout(20_000), ctx)
        const before = await until(
          place.info,
          (info) => own(info.name),
          soon
        ).catch(() => undefined)
        ctx.abortSignal?.throwIfAborted()
        let now = before?.name
        const rename = async (name: string) => {
          if (now === undefined || place.info.value.name !== now) return false
          if (name === now) return true
          const may = withTicks(place, "rename")
          if (!may) return false
          await may.setName({ name }, ctx)
          now = name
          return true
        }
        const quick = heuristicAgentName(text, images)
        if (now !== undefined && quick && (await rename(quick))) {
          const folder = known.location?.folder ?? ""
          const { text: answer, error } = await askModel(
            { harness, settings, typed },
            { prompt: namePrompt(text, folder, images), tokens: 2000 },
            withAbortSignal(AbortSignal.timeout(45_000), ctx)
          ).catch((error: unknown) => ({ text: "", error: String(error) }))
          ctx.abortSignal?.throwIfAborted()
          const name = cleanupCandidate(answer)
          if (name) {
            // The reference follows a rename a moment later.
            await until(place.info, (info) => info.name === now, soon).catch(
              () => {}
            )
            await rename(name)
          } else reportError("names: kept the first one", new Error(error), ctx)
        }
        writeFileSync(done, "", { mode: 0o600 })
      } finally {
        place.release()
      }
    })
  })
}
