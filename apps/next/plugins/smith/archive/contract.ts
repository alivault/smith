import {
  arr,
  bool,
  SessionId,
  int,
  method,
  nul,
  obj,
  oneOf,
  opt,
  Server,
  str,
  type Static,
  union,
} from "@earendil-works/pi-roam/v1"
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { smith } from "../plugin.ts"

export const labels = smith.messages(
  {
    en: {
      title: "Legacy archive",
      open: "Browse legacy archive",
      denied: "Only the signed-in machine owner can read an archive.",
    },
  },
  "legacy-archive"
)
const id = str({ max: 17, pattern: "^s[1-9][0-9]*$" })
const version = str({ min: 36, max: 36 })
const cursor = int({ min: 1, max: Number.MAX_SAFE_INTEGER })
const next = union([cursor, nul()])
const agent = obj({ id, name: str({ max: 161 }), createdAt: int() })
const sessions = obj({ version, agents: arr(agent), next })
const messages = obj({
  version,
  agent,
  next,
  messages: arr(
    obj({
      id: cursor,
      role: oneOf("user", "assistant"),
      text: str({ max: 16001 }),
      timestamp: union([int(), nul()]),
    })
  ),
})
const search = obj({
  query: str({ max: 120 }),
  version: opt(version),
  before: opt(cursor),
})
const detail = obj({ id, version, after: opt(cursor) })
export type Search = Static<typeof search>
export type Detail = Static<typeof detail>
export type Sessions = Static<typeof sessions>
export type Messages = Static<typeof messages>

// This object has no shared state, routes, write methods or client path.
export const Archive = smith.remote(
  "legacy-archive",
  {
    version: 1,
    params: {},
    state: {},
    admission: obj({}),
    hostAddress: () => Server(),
    methods: {
      verify: method(
        obj({ session: SessionId, conversation: ConversationKey, version }),
        bool()
      ),
      sessions: method(search, union([sessions, nul()])),
      messages: method(detail, union([messages, nul()])),
    },
  },
  { linger: false }
)
