import {
  method,
  forbidden,
  type FacetHost,
  type PiRoamPrincipal,
} from "@earendil-works/pi-roam/v1"
import {
  admitOwner,
  callerKey,
  OwnerAccess,
} from "@earendil-works/pi-roam/v1/server"
import { smith } from "../plugin.ts"
import { ProjectOrder, Order } from "./order.ts"

const Stored = smith.document("sidebar-order", {
  version: 1,
  schema: Order,
  persist: true,
  initial: () => ({ ids: [] }),
  checkpointWhen: () => true,
})

const Store = smith.local("order-store", {
  version: 1,
  params: {},
  members: { order: Order, save: method(Order), append: method(Order) },
})
export function serveOrder(host: FacetHost<PiRoamPrincipal>) {
  host.serve(Store, (_, self) => {
    const order = self.document(Stored)
    return {
      order,
      save: async ({ ids }, ctx) => {
        await order.change((draft) => {
          draft.ids = [...new Set(ids)]
        }, ctx)
        return null
      },
      append: async ({ ids }, ctx) => {
        await order.change((draft) => {
          draft.ids = [...new Set([...draft.ids, ...ids])]
        }, ctx)
        return null
      },
    }
  })
  host.serve(
    ProjectOrder,
    (_, principal, _admission, self) => {
      const store = self.get(Store, {})
      const { owner } = self.get(OwnerAccess, {
        callerKey: callerKey(principal),
      })
      function check() {
        if (!owner.value || principal.kind !== "person")
          throw forbidden("Owner required")
      }
      return {
        order: store.order,
        save: (args, ctx) => {
          check()
          return store.save(args, ctx)
        },
        append: (args, ctx) => {
          check()
          return store.append(args, ctx)
        },
      }
    },
    { admit: admitOwner }
  )
}
