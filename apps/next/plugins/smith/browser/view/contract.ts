import {
  bytes,
  checkValue,
  int,
  oneOf,
  method,
  nul,
  obj,
  opt,
  Server,
  Session,
  SessionId,
  type Static,
  str,
  union,
} from "@earendil-works/pi-roam/v1"
import { MachineId } from "@earendil-works/pi-roam/v1/environments"
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { smith } from "../../plugin.ts"

const scope = {
  session: SessionId,
  conversation: ConversationKey,
  machine: MachineId,
}
export type Scope = {
  session: SessionId
  conversation: ConversationKey
  machine: MachineId
}
export const maxBytes = 1024 * 1024
export const uuid = str({
  min: 36,
  max: 36,
  pattern: "^[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}$",
})
const generation = uuid
export const Control = obj({
  generation,
  lease: uuid,
  action: oneOf("take", "click", "up", "down", "back", "release", "discard"),
  frame: opt(uuid),
  x: opt(int({ min: 0, max: 1279 })),
  y: opt(int({ min: 0, max: 799 })),
})
export type Control = Static<typeof Control>
export const WorkerControl = obj({
  request: Control,
  signIn: str({ min: 1, max: 512 }),
})
export function validControl(input: Control) {
  if (checkValue(Control, input) !== undefined) return false
  if (input.action === "click")
    return (
      input.frame !== undefined &&
      input.x !== undefined &&
      input.y !== undefined
    )
  if (input.x !== undefined || input.y !== undefined) return false
  return ["release", "discard"].includes(input.action)
    ? input.frame === undefined
    : input.frame !== undefined
}
// A method, never a watched value. There is no stored/shared latest frame.
// null stops this viewing grant. A generation without a JPEG means busy.
const frame = obj({
  generation,
  frame: opt(uuid),
  jpeg: opt(bytes({ max: maxBytes })),
})
export type Frame = Static<typeof frame>
const capture = method(
  obj({ generation: opt(generation) }),
  union([frame, nul()])
)
export const BrowserPane = smith.remote(
  "live-browser-pane",
  {
    version: 1,
    params: scope,
    hostAddress: () => Server(),
    admission: obj({}),
    state: {},
    methods: { capture, control: method(Control) },
  },
  { linger: false }
)
export const BrowserWorker = smith.remote(
  "live-browser-worker",
  {
    version: 1,
    params: scope,
    hostAddress: ({ session }) => Session({ session }),
    admission: obj({}),
    state: {},
    methods: { capture, control: method(WorkerControl) },
  },
  { linger: false }
)
