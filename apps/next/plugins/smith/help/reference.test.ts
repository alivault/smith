import assert from "node:assert/strict"
import test from "node:test"
import {
  bindingsOf,
  type DeclaredCommands,
} from "@earendil-works/pi-roam/v1/web/kit"
import { formatKeys, matches, section } from "./reference.ts"

const plugin = "alivault.smith"
const id = `${plugin}.open-agent-by-position`
const commands = new Map([
  [
    id,
    {
      value: {
        keys: [
          { key: "alt+1", args: 1 },
          { key: "alt+2", args: 2 },
        ],
      },
    },
  ],
  ["pi.layout.focus-left", { value: { keys: ["mod+; left"] } }],
]) as unknown as DeclaredCommands

test("reference follows personalized and removed keys, including numbered arguments", () => {
  const keys = bindingsOf(
    commands,
    {
      admin: new Map([[id, { remove: ["alt+2"] }]]),
      pi: new Map([[id, { add: [{ key: "ctrl+4", args: 2 }] }]]),
      person: new Map([
        [id, { remove: ["alt+1"], add: [{ key: "alt+7", args: 1 }] }],
        ["pi.layout.focus-left", { remove: ["mod+; left"] }],
      ]),
    },
    false
  )
  assert.equal(
    formatKeys(keys.byCommand.get(id) ?? [], false),
    "Alt+7 → 1 · Ctrl+4 → 2"
  )
  assert.equal(
    formatKeys(keys.byCommand.get("pi.layout.focus-left") ?? [], false),
    ""
  )
})
test("pane chords follow the device and can be found by modifier name", () => {
  for (const apple of [true, false]) {
    const bound =
      bindingsOf(commands, undefined, apple).byCommand.get(
        "pi.layout.focus-left"
      ) ?? []
    const label = formatKeys(bound, apple)
    assert.equal(label, apple ? "⌘; ←" : "Ctrl+; ←")
    assert.ok(
      matches(apple ? "command left" : "control left", [label, "Focus left"])
    )
  }
  assert.ok(matches("option 1", ["⌥1"]))
  assert.ok(!matches("right", ["Focus left"]))
})
test("Smith commands are covered without requiring known IDs; unrelated plugins stay out", () => {
  assert.equal(section(`${plugin}.new-feature`, plugin), "smith")
  assert.equal(section("pi.layout.focus-left", plugin), "panes")
  assert.equal(section("pi.transcript.send", plugin), "composer")
  assert.equal(section(`${plugin}-other.foo`, plugin), undefined)
})

test("only contiguous unmodified numbered mappings share a range", () => {
  const positions = new Map([
    [
      id,
      {
        value: {
          keys: Array.from({ length: 9 }, (_, index) => ({
            key: `alt+${index + 1}`,
            args: index + 1,
          })),
        },
      },
    ],
  ]) as unknown as DeclaredCommands
  const bound = bindingsOf(positions, undefined, false).byCommand.get(id)!
  assert.equal(formatKeys(bound, false), "Alt+1–Alt+9")
  assert.match(
    formatKeys(
      bound.filter((row) => row.args !== 5),
      false
    ),
    /Alt\+6 → 6/
  )
  assert.match(formatKeys([...bound].reverse(), false), /Alt\+9 → 9/)
})
