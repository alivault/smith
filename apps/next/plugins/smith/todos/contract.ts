import {
  arr,
  method,
  obj,
  oneOf,
  opt,
  Session,
  SessionId,
  type Static,
  str,
} from "@earendil-works/pi-roam/v1"
import { smith } from "../plugin.ts"

const id = str({ min: 1, max: 32 })
const text = str({ min: 1, max: 300, pattern: "\\S" })
const note = str({ max: 2000 })
const status = oneOf("pending", "active", "done", "blocked")
export const limit = 100
export const Items = arr(obj({ id, text, status, note: opt(note) }), {
  max: limit,
})
export type Item = Static<typeof Items>[number]
/** Items as someone writes them: the list gives them their ids. */
export const NewItems = arr(
  obj({ text, status: opt(status), note: opt(note) }),
  { max: limit }
)
export const Change = obj({
  op: oneOf("list", "set", "add", "update", "remove", "clear"),
  items: opt(NewItems),
  id: opt(id),
  text: opt(text),
  status: opt(status),
  note: opt(note),
  scope: opt(oneOf("done", "all")),
})
export type Change = Static<typeof Change>

export const Todos = smith.remote("todos", {
  version: 1,
  params: { session: SessionId },
  hostAddress: ({ session }) => Session({ session }),
  admission: obj({}),
  state: { items: Items },
  methods: { change: method(Change) },
  ticks: {
    read: { gives: ["items"] },
    send: { gives: ["change"] },
  },
})
