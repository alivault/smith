import {
  type FacetHost,
  forbidden,
  invalid,
  type PiRoamPrincipal,
  until,
} from "@earendil-works/pi-roam/v1"
import { conversationId, inputAuthor } from "@earendil-works/pi-roam/v1/harness"
import {
  admitBySessionAccess,
  InboxDoc,
} from "@earendil-works/pi-roam/v1/worker"
import { SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness"
import { Queue } from "./contract.ts"
import { moveItem } from "./order.ts"

export function serveQueue(host: FacetHost<PiRoamPrincipal>) {
  host.serve(
    Queue,
    ({ conversation }, _principal, _admitted, self) => {
      const harness = self.registry(SessionHarness)
      const id = conversationId(conversation)
      return {
        async move(args, ctx) {
          const caller = ctx.principal
          if (caller?.kind !== "person")
            throw forbidden("queue: only a person moves a message")
          const open = await until(harness, (v) => !!v && !v.closing, ctx)
          if (!(await open?.durable.conversation(id, ctx)))
            throw invalid("args", "queue: no such conversation")
          return open!.durable.commit(async (tx) => {
            const { items } = await tx.doc(InboxDoc, id)
            const item = items.find((each) => each.id === args.item)
            if (!item || item.mode === "write") return "changed" as const
            // As taking one back: only who sent it.
            const author = inputAuthor(item.entry)
            if (author?.kind !== "person" || author.person !== caller.person)
              throw forbidden("queue: only its sender moves a message")
            return moveItem(items, args)
              ? ("moved" as const)
              : ("changed" as const)
          }, ctx)
        },
      }
    },
    { admit: admitBySessionAccess(Queue) }
  )
}
