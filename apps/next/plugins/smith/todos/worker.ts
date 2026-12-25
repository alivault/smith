import {
  arr,
  type FacetHost,
  int,
  method,
  obj,
  opt,
  type PiRoamPrincipal,
  str,
} from "@earendil-works/pi-roam/v1"
import {
  admitBySessionAccess,
  chord,
  defineExtension,
} from "@earendil-works/pi-roam/v1/worker"
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness"
import { smith } from "../plugin.ts"
import { Change, Items, Todos } from "./contract.ts"
import { apply, format } from "./model.ts"

// Each worker has its own persistent session store. Neither the tool nor the
// page supplies a storage key; a page reaches that worker through Session.
const List = smith.document("todo-list", {
  version: 1,
  schema: obj({ nextId: int({ min: 1 }), items: Items, applied: arr(str()) }),
  initial: () => ({ nextId: 1, items: [], applied: [] }),
  persist: true,
  checkpointWhen: () => true,
})
const Store = smith.local("todo-store", {
  version: 1,
  params: {},
  members: {
    items: Items,
    change: method(obj({ change: Change, call: opt(str()) })),
  },
})

export function registerTodoTools(host: FacetHost<PiRoamPrincipal>) {
  host.serve(Store, (_params, local) => {
    const list = local.document(List)
    return {
      items: local.derive([list], ([value]) => value.items),
      change: ({ change, call }, ctx) =>
        local.tx(async (tx) => {
          apply(await tx.draft(list), change, call)
          return null
        }, ctx),
    }
  })
  host.serve(
    Todos,
    (_params, _principal, _admitted, remote) => {
      const store = remote.get(Store, {})
      return {
        items: () => store.items,
        change: (change, ctx) => store.change({ change }, ctx),
      }
    },
    { admit: admitBySessionAccess(Todos) }
  )

  return defineExtension({
    name: smith.id("todos"),
    tools: [
      defineTool({
        name: "todo",
        direct: true,
        scope: "main",
        description:
          "Track work with 3 or more steps in this session's live Todos pane. Use op=list to read the current list, including edits by the user. set replaces the list with items; add appends items or one text. update changes status, text or note by id. remove takes id. clear removes done items (scope=all removes everything). Keep titles short and put details in note. Mark one active at a time, then done or blocked.",
        parameters: Change,
        replay: "safe",
        execute: (change, api, context) =>
          chord(async (ctx) => {
            const store = await ctx.get(Store, {})
            if (change.op !== "list")
              await store.change(
                {
                  change,
                  call: JSON.stringify([api.conversationId, api.callId]),
                },
                ctx
              )
            return {
              output: [
                { type: "text" as const, text: format(store.items.value) },
              ],
            }
          }, context),
      }),
    ],
  })
}
