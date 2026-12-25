import {
  admin,
  arr,
  editor,
  int,
  method,
  obj,
  opt,
  str,
  viewer,
} from "@earendil-works/pi-roam/v1"
import { smith } from "../plugin.ts"
import { MOST, PATTERN, PATTERNS } from "./values.ts"

export const labels = smith.messages(
  {
    en: {
      title: "Subagents and worktrees",
      hidden: "Agents here have no subagent limit, and copy no files.",
      read: "See the limits of agents",
      use: "Work within them",
      edit: "Change the limits of agents",
    },
  },
  "limits"
)
const Count = int({ min: 0, max: MOST })
const Copy = arr(str({ pattern: PATTERN }), { max: PATTERNS })
export const Values = obj({ subagents: Count, copy: Copy })
const Change = obj({ subagents: opt(Count), copy: opt(Copy) })

/** One applies at a place: the nearest at or above it. */
export const LimitsKind = smith.thing("limits", {
  version: 1,
  make: { atLeast: { people: editor, agents: admin } },
  override: true,
  state: { values: Values },
  methods: { change: method(Change, Values) },
  ticks: {
    read: { label: labels.message("read"), gives: ["values"], atLeast: viewer },
    use: {
      label: labels.message("use"),
      for: "agents",
      gives: ["read"],
      atLeast: viewer,
    },
    edit: {
      label: labels.message("edit"),
      gives: ["read", "change"],
      atLeast: { people: editor, agents: admin },
    },
  },
  input: Change,
  seed: { name: "Subagents and worktrees", input: {} },
})
