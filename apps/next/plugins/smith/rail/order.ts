import {
  arr,
  method,
  obj,
  Server,
  WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import { smith } from "../plugin.ts"

export const Order = obj({ ids: arr(WorkspaceId, { max: 5000 }) })
export const ProjectOrder = smith.remote("project-order", {
  version: 1,
  params: {},
  hostAddress: () => Server(),
  admission: obj({}),
  state: { order: Order },
  methods: { save: method(Order), append: method(Order) },
})
