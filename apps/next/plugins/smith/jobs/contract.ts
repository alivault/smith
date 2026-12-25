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
import { MachineId } from "@earendil-works/pi-roam/v1/environments"
import { TerminalId } from "@earendil-works/pi-roam/v1/terminals"
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { smith } from "../plugin.ts"

const id = int({ min: 1, max: Number.MAX_SAFE_INTEGER })
const row = obj({
  id,
  name: str(),
  terminal: opt(TerminalId),
  startedAt: int(),
  endedAt: opt(int()),
  status: oneOf(
    "queued",
    "running",
    "exited",
    "failed",
    "timeout",
    "stopped",
    "lost"
  ),
  exitCode: opt(int()),
  tail: str(),
})
export type JobRow = Static<typeof row>
const rows = arr(row, { max: 38 })
const view = obj({ rows, canStop: bool() })
export type JobView = Static<typeof view>
const scope = {
  session: SessionId,
  conversation: ConversationKey,
  machine: MachineId,
}
export type Scope = {
  session: SessionId
  machine: MachineId
  conversation: ConversationKey
}
const request = obj({ id, startedAt: int(), confirmed: lit(true) })
export type StopRequest = Static<typeof request>
const stop = method(request)
export const JobPane = smith.remote("job-pane", {
  version: 1,
  params: scope,
  hostAddress: () => Server(),
  admission: obj({ canStop: bool() }),
  state: {},
  methods: { list: method(obj({}), view), stop },
})
export const JobWorker = smith.remote("job-worker", {
  version: 1,
  params: scope,
  hostAddress: ({ session }) => Session({ session }),
  admission: obj({}),
  state: {},
  methods: { list: method(obj({}), rows), stop },
})

// Control waits only need a count, never the command or the output.
export const JobActivity = smith.remote("job-activity", {
  version: 1,
  params: { session: SessionId, conversation: ConversationKey },
  hostAddress: ({ session }) => Session({ session }),
  admission: obj({}),
  state: {},
  methods: { count: method(obj({}), int({ min: 0, max: 8 })) },
})
