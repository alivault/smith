import {
  arr,
  bool,
  int,
  method,
  obj,
  oneOf,
  opt,
  PersonId,
  Server,
  Session,
  SessionId,
  type Static,
  str,
  WorkspaceId,
} from "@earendil-works/pi-roam/v1"
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { smith } from "../plugin.ts"

const id = int({ min: 1, max: Number.MAX_SAFE_INTEGER })
const position = {
  main: ConversationKey,
  head: int({ min: 0, max: Number.MAX_SAFE_INTEGER }),
}
const destination = { conversation: ConversationKey }
const view = obj({
  ...position,
  busy: bool(),
  messages: arr(
    obj({
      entry: id,
      text: str(),
      kind: oneOf("editable", "user", "assistant"),
    })
  ),
  older: opt(id),
  branches: arr(obj({ ...destination, label: str() })),
})
export type BranchView = Static<typeof view>
const edited = obj({ ...destination, text: str() })

export const Branches = smith.remote("branches", {
  version: 3,
  params: { session: SessionId },
  hostAddress: () => Server(),
  admission: obj({}),
  state: {},
  methods: {
    list: method(obj({ maxEntry: opt(id) }), view),
    fork: method(obj({ ...position, entry: id }), obj(destination)),
    edit: method(obj({ ...position, entry: id }), edited),
    restore: method(obj({ ...position, ...destination }), obj(destination)),
    /** A new agent with this conversation, up to and with its newest entry. */
    clone: method(obj(position), obj({ workspace: WorkspaceId })),
  },
})

// The caller identity for these methods comes only from the admitting server.
export const BranchWorker = smith.remote("branch-worker", {
  version: 3,
  params: { session: SessionId },
  hostAddress: ({ session }) => Session({ session }),
  admission: obj({}),
  state: {},
  methods: {
    list: method(obj({ person: PersonId, maxEntry: opt(id) }), view),
    prepare: method(
      obj({ ...position, entry: id, person: PersonId, after: bool() }),
      edited
    ),
    check: method(obj({ ...position, ...destination })),
    // Entries as JSON: other plugins' data, which only their agent reads.
    copy: method(
      obj({
        ...position,
        after: int({ min: 0, max: Number.MAX_SAFE_INTEGER }),
      }),
      obj({ entries: str(), last: int(), done: bool() })
    ),
    paste: method(obj({ entries: str(), done: bool() })),
  },
})
