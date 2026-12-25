import {
  SessionSummary,
  SessionWorkspace,
} from "@earendil-works/pi-roam/v1/sessions"
import { smith } from "../plugin.ts"

// Only the newest answers are needed. A final answer moves its session to the
// first page even if it was previously far down the list.
export const NotificationSessions = smith.selection("notification-sessions", {
  kinds: [SessionWorkspace],
  depth: "below",
  sort: [
    {
      by: "summary",
      field: SessionSummary.field("answeredAt").field,
      dir: "desc",
    },
  ],
})

import { int, method, obj, Server } from "@earendil-works/pi-roam/v1"
export const Desk = smith.remote("desk-presence", {
  version: 1,
  params: {},
  state: {},
  admission: obj({}),
  hostAddress: () => Server(),
  methods: { input: method(obj({ age: int({ min: 0, max: 600000 }) })) },
})
