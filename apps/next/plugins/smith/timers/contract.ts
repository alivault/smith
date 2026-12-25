import {
  arr,
  bool,
  int,
  lit,
  method,
  obj,
  oneOf,
  opt,
  Server,
  Session,
  SessionId,
  type Static,
  str,
} from "@earendil-works/pi-roam/v1"
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { smith } from "../plugin.ts"

export const pendingLimit = 8
export const rowLimit = 32
export const horizon = 30 * 86400000
export const id = int({ min: 1, max: Number.MAX_SAFE_INTEGER })
const row = obj({
  id,
  createdAt: int(),
  label: str({ max: 120 }),
  message: str({ min: 1, max: 1024 }),
  nextAt: opt(int()),
  everyMs: opt(int({ min: 10000, max: horizon })),
  runs: int({ min: 0, max: 20 }),
  maxRuns: int({ min: 1, max: 20 }),
  status: oneOf("pending", "done", "cancelled", "skipped"),
})
export type TimerRow = Static<typeof row>
const rows = arr(row, { max: rowLimit })
const params = { session: SessionId, conversation: ConversationKey }
const request = obj({ id, createdAt: int(), confirmed: lit(true) })
export type Cancel = Static<typeof request>
const cancel = method(request)
export const TimerPane = smith.remote("timer-pane", {
  version: 1,
  params,
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: { list: method(obj({}), obj({ rows, canCancel: bool() })), cancel },
})
export const TimerWorker = smith.remote("timer-worker", {
  version: 1,
  params,
  hostAddress: ({ session }) => Session({ session }),
  admission: obj({}),
  state: {},
  methods: { list: method(obj({}), rows), cancel },
})
// Control waits need only a pending count, not reminder contents.
export const TimerActivity = smith.remote("timer-activity", {
  version: 1,
  params,
  hostAddress: ({ session }) => Session({ session }),
  admission: obj({}),
  state: {},
  methods: { count: method(obj({}), int({ min: 0, max: pendingLimit })) },
})
