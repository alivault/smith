import {
  bool,
  int,
  method,
  obj,
  Server,
  SessionId,
} from "@earendil-works/pi-roam/v1"
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness"
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions"
import { smith } from "../plugin.ts"

// Only the first page is needed. A message to an agent and its final answer
// both move its session there, so also one that failed is on it.
export const NotificationSessions = smith.selection("notification-sessions", {
  kinds: [SessionWorkspace],
  depth: "below",
  sort: [{ by: "touchedAt", dir: "desc" }],
})

export const Desk = smith.remote("desk-presence", {
  version: 1,
  params: {},
  state: {},
  admission: obj({}),
  hostAddress: () => Server(),
  methods: { input: method(obj({ age: int({ min: 0, max: 600000 }) })) },
})
/** Whether a timer or a job of an agent that is still will bring it back. */
export const Waiting = smith.remote("turn-waiting", {
  version: 1,
  params: {},
  state: {},
  admission: obj({}),
  hostAddress: () => Server(),
  methods: {
    ask: method(
      obj({ session: SessionId, conversation: ConversationKey }),
      bool()
    ),
  },
})
