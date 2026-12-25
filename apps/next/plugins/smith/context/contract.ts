import {
  admin,
  bool,
  editor,
  int,
  method,
  obj,
  opt,
  viewer,
} from "@earendil-works/pi-roam/v1"
import { smith } from "../plugin.ts"
import { HIGHEST } from "./levels.ts"

export const labels = smith.messages(
  {
    en: {
      title: "Compaction",
      hidden: "Agents here compact near the model's limit.",
      read: "See when agents compact",
      use: "Compact by it",
      edit: "Change when agents compact",
    },
  },
  "context"
)
// 0: no fixed level. The page asks for a sensible one, a tool may be exact.
const Level = int({ min: 0, max: HIGHEST })
export const Values = obj({ automatic: bool(), compactAt: Level })
const Change = obj({ automatic: opt(bool()), compactAt: opt(Level) })

/**
 * When agents summarize old messages. One applies at a place: the nearest at or
 * above it, so a project or a single agent can have its own.
 */
export const ContextKind = smith.thing("context", {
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
  seed: { name: "Compaction", input: {} },
})
