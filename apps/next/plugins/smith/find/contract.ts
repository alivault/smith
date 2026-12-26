import {
  arr,
  int,
  method,
  nul,
  obj,
  oneOf,
  opt,
  Server,
  SessionId,
  type Static,
  str,
  union,
} from "@earendil-works/pi-roam/v1"
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { smith } from "../plugin.ts"

const id = int({ min: 1, max: Number.MAX_SAFE_INTEGER })
const Hit = obj({
  entry: id,
  /** The message to show for it: tool output has none of its own. */
  target: id,
  role: oneOf("user", "assistant", "tool"),
  snippet: str(),
})
export type Hit = Static<typeof Hit>
const Found = obj({
  hits: arr(Hit),
  /** Where the next, earlier part starts. Null at the start. */
  next: union([id, nul()]),
})
export type Found = Static<typeof Found>
export const queryMax = 200

/** Finds text in one conversation, newest first, as the person who asks. */
export const Find = smith.remote("find", {
  version: 1,
  params: { session: SessionId, conversation: ConversationKey },
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    search: method(
      obj({ query: str({ min: 1, max: queryMax }), before: opt(id) }),
      Found
    ),
  },
})
