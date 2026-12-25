import {
  arr,
  int,
  method,
  num,
  obj,
  oneOf,
  Server,
} from "@earendil-works/pi-roam/v1"
import { smith } from "../plugin.ts"

/** Memory on the device Smith runs on. Totals only, never what runs there. */
export const Resources = smith.remote("resources", {
  version: 1,
  params: {},
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    memory: method(
      obj({}),
      obj({
        total: num(),
        available: num(),
        parts: arr(
          obj({
            kind: oneOf("server", "agents", "jobs", "browsers"),
            bytes: num(),
            processes: int(),
          })
        ),
      })
    ),
  },
})
