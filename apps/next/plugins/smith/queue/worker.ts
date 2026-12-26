import {
  BACKGROUND_CONTEXT,
  type Context,
  type Ctx,
  type EpochMs,
  type FacetHost,
  forbidden,
  invalid,
  type PiRoamPrincipal,
  reportError,
  until,
} from "@earendil-works/pi-roam/v1"
import {
  conversationId,
  drawnInput,
  inputAuthor,
} from "@earendil-works/pi-roam/v1/harness"
import {
  admitBySessionAccess,
  ConversationBusy,
  fitImages,
  imageLimits,
  InboxDoc,
  WorkerRuntime,
} from "@earendil-works/pi-roam/v1/worker"
import { Expansion } from "@earendil-works/pi-roam/v1/worker/mentions"
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness"
import { Queue } from "./contract.ts"
import { hasNext, isHeld, type Item, reword, said, type Said } from "./edit.ts"
import { moveItem } from "./order.ts"

// The page asks again every 30 seconds. Then a page that went away does not
// keep the agent waiting.
const HOLD_MS = 120_000
// How long the agent side may take to read the pictures, as at a send.
const READ_MS = 30_000

export function serveQueue(host: FacetHost<PiRoamPrincipal>) {
  // Ends the holds of pages that went away, one timer for each conversation.
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  host.serve(
    Queue,
    ({ conversation }, _principal, _admitted, self) => {
      const harness = self.registry(SessionHarness)
      const runtime = self.registry(WorkerRuntime)
      const id = conversationId(conversation)
      async function change<T>(
        with_: (items: Item[]) => { result: T; released?: boolean },
        ctx: Context
      ) {
        const open = await until(harness, (v) => !!v && !v.closing, ctx)
        const talk = await open?.durable.conversation(id, ctx)
        if (!talk) throw invalid("args", "queue: no such conversation")
        return open!.durable.commit(async (tx) => {
          const items = (await tx.doc(InboxDoc, id)).items as Item[]
          const { result, released } = with_(items)
          // An agent that ended its work while the first message was edited
          // takes it now. One that still works takes it by itself.
          if (released && hasNext(items))
            try {
              await talk.admit(tx, { type: "continue" })
            } catch (error) {
              if (!(error instanceof ConversationBusy)) throw error
            }
          return result
        }, ctx)
      }
      const own = (
        items: Item[],
        item: number,
        caller: PiRoamPrincipal | undefined
      ) => {
        if (caller?.kind !== "person")
          throw forbidden("queue: only a person changes a message")
        const found = items.find((each) => each.id === item)
        if (!found || found.mode === "write") return
        // As taking one back: only who sent it.
        const author = inputAuthor(found.entry)
        if (author?.kind !== "person" || author.person !== caller.person)
          throw forbidden("queue: only its sender changes a message")
        return found
      }
      /** Ends the holds that are over, and comes back for those that are not. */
      async function release() {
        const next = await change((items) => {
          const over = items.filter((each) => each.smithHeld && !isHeld(each))
          for (const each of over) delete each.smithHeld
          return {
            result: Math.min(
              ...items.map((each) => each.smithHeld ?? Infinity)
            ),
            released: over.length > 0,
          }
        }, BACKGROUND_CONTEXT)
        if (next < Infinity) later(next - Date.now())
      }
      function later(ms: number) {
        clearTimeout(timers.get(conversation))
        const timer = setTimeout(
          () => {
            timers.delete(conversation)
            release().catch((error) =>
              reportError("queue: end of an edit", error, BACKGROUND_CONTEXT)
            )
          },
          Math.max(0, ms) + 100
        )
        timer.unref()
        timers.set(conversation, timer)
      }
      /**
       * All its mentions read again, as when it is sent: together they have one
       * limit and one count.
       */
      async function read({ text, mentions }: Said, ctx: Ctx): Promise<Said> {
        const expansion = await ctx.get(Expansion, {})
        const { mentions: found } = await expansion.expand(
          {
            conversation,
            // A text that starts with "/" would be made a prompt again.
            text: ` ${text}`,
            mentions: mentions.map(({ mention }) => mention),
            deadline: (Date.now() + READ_MS) as EpochMs,
          },
          ctx
        )
        const { images } = runtime.value
        return {
          text,
          mentions: await Promise.all(
            found.map(async ({ mention: { outcome, ...mention }, content }) => {
              const blocks: typeof content = []
              for (const block of content) {
                const fitted =
                  block.type === "image"
                    ? await fitImages([block], imageLimits(undefined), images)
                    : undefined
                if (fitted?.kind !== "fitted") {
                  blocks.push(block)
                  continue
                }
                blocks.push(...(fitted.content as typeof content))
                if (fitted.notes.length > 0)
                  blocks.push({ type: "text", text: fitted.notes.join(" ") })
              }
              return { mention, outcome, content: blocks }
            })
          ),
        }
      }
      // This program can have started again since a hold.
      if (!timers.has(conversation)) later(0)
      return {
        move: (args, ctx) =>
          change((items) => {
            const moved =
              own(items, args.item, ctx.principal) && moveItem(items, args)
            return {
              result: moved ? ("moved" as const) : ("changed" as const),
              // Another message can be the first now.
              released: !!moved,
            }
          }, ctx),
        async hold({ item }, ctx) {
          const result = await change((items) => {
            const found = own(items, item, ctx.principal)
            if (!found || drawnInput(found.entry as never))
              return { result: "changed" as const }
            found.smithHeld = Date.now() + HOLD_MS
            return { result: "held" as const }
          }, ctx)
          if (result === "held" && !timers.has(conversation)) later(HOLD_MS)
          return result
        },
        async edit({ item, parts }, ctx) {
          const mine = (items: Item[]) => {
            const found = own(items, item, ctx.principal)
            return found && !drawnInput(found.entry as never)
              ? found
              : undefined
          }
          const written = (found: Item) => {
            const now = said(found, parts!)
            if (!now) throw invalid("args", "queue: a message says something")
            return now
          }
          let next: Said | undefined
          if (parts?.some((part) => typeof part === "object")) {
            next = await change((items) => {
              const found = mine(items)
              // It keeps waiting while its pictures are read.
              if (found) found.smithHeld = Date.now() + HOLD_MS
              return { result: found && written(found) }
            }, ctx)
            if (!next) return "changed" as const
            next = await read(next, ctx)
          }
          return change((items) => {
            const found = mine(items)
            if (!found) return { result: "changed" as const }
            if (parts) reword(found, next ?? written(found))
            delete found.smithHeld
            return { result: "edited" as const, released: true }
          }, ctx)
        },
      }
    },
    { admit: admitBySessionAccess(Queue) }
  )
}
