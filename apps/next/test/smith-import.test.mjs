import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { importArgs, plan } from "../lib/import/run.mjs"
import {
  apply,
  conversation,
  convert,
  copyDatabase,
  openCopy,
  readSmith,
} from "../lib/import/smith.mjs"
import { answer, call, result, said, smithData } from "./smith-fixture.mjs"

const numbered = (...entries) =>
  entries.map((entry, i) => ({ id: i + 1, ...entry }))
const all = (...entries) => [...convert(numbered(...entries))]

test("a document is its state and the changes since", () => {
  const state = { name: "abcdef", items: [{ done: false }], gone: 1 }
  assert.deepEqual(
    apply(state, [
      ["s", ["items", 0, "done"], true],
      ["a", ["name"], "gh"],
      ["t", ["name"], 2],
      ["d", ["gone"]],
      ["p", ["items"], 1, 0, [{ done: false }]],
      ["m", ["items"], [1, 0]],
    ]),
    { name: "cdefgh", items: [{ done: false }, { done: true }] }
  )
  assert.deepEqual(apply({}, [["r", { a: 1 }]]), { a: 1 })
  // Never a guess: a wrong name or a lost message would go unnoticed.
  assert.throws(() => apply({}, [["x", ["a"], 1]]), /change/)
})

test("what a person said and what Smith said stay apart", () => {
  const image = { type: "image", mimeType: "image/png", data: "AA==" }
  const rows = all(
    said("Fix it", 1),
    said("[Job finished] build exited with code 0", 2),
    said([{ type: "text", text: "Like this" }, image], 3)
  )
  assert.deepEqual(
    rows.map(({ kind, said, own, at }) => [kind, said, own, at]),
    [
      ["said", "Fix it", true, 1],
      ["said", "[Job finished] build exited with code 0", false, 2],
      ["said", "Like this", true, 3],
    ]
  )
  assert.deepEqual(rows[2].images, [image])
})

test("every step has one result, right after its call", () => {
  const rows = all(
    said("Go", 1),
    answer([call("a", "bash"), call("b", "todo")], 2),
    result("a", "bash", "ok", 3, { exitCode: 0 }),
    // Cut off: `b` never ended.
    said("And now?", 4),
    result("b", "todo", "late", 5),
    answer([call("c", "todo")], 6),
    result("c", "todo", "ok", 7, { big: true }),
    // A model never sees a failed answer, so nor a result for it.
    answer([call("d", "bash")], 8, { stopReason: "aborted" }),
    answer([call("e", "bash")], 9)
  )
  assert.deepEqual(
    rows.map(({ kind, model }) =>
      kind === "pi.tool-result"
        ? [model[0].toolCallId, model[0].isError, model[0].details]
        : kind
    ),
    [
      "said",
      "pi.assistant",
      ["a", false, { exitCode: 0 }],
      ["b", true, undefined],
      "said",
      "pi.assistant",
      ["c", false, undefined],
      "pi.assistant",
      "pi.assistant",
      ["e", true, undefined],
    ]
  )
  assert.equal(new Set(rows.map(({ id }) => id)).size, rows.length)
})

test("a summary still starts where it did", () => {
  const system = { kind: "pi.system", model: [{ role: "system", content: "" }] }
  const rows = all(said("Old", 1), system, said("Kept", 3), {
    kind: "pi.compaction",
    model: [{ role: "user", content: "Summary", timestamp: 4 }],
    head: 2,
  })
  assert.deepEqual(
    rows.map(({ id }) => id),
    [1, 3, 4]
  )
  assert.equal(rows[2].head, 3)
})

test("reads the agents that Smith shows, from a copy", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "smith-import-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const app = join(root, "app")
  mkdirSync(app)
  const entries = [{ id: 11, ...said("Hello", 5) }]
  smithData(
    join(root, "smith"),
    [app, "/gone"],
    [
      {
        id: 1,
        meta: { cwd: app, name: "Main", lastMessageAt: 5 },
        changes: [[["s", ["name"], "Renamed"]]],
        model: { provider: "openai-codex", modelId: "gpt-9" },
        todos: [{ id: "1", text: "One", status: "active" }],
        entries: [...entries, { id: 12, ...answer("After the fork", 6) }],
      },
      {
        id: 2,
        meta: { cwd: "/gone/tree", group: app, name: "Fork", archived: true },
        parent: { conversationId: 1, at: 11 },
        entries: [{ id: 21, ...answer("Its own", 7) }],
      },
      { id: 3, meta: { cwd: app, replacedBy: "s1" }, entries: [] },
      { id: 4, meta: { cwd: app, parent: "s1", archived: true }, entries: [] },
      { id: 5, meta: { cwd: app, parent: "s1", name: "Sub" }, entries: [] },
      { id: 6, meta: { cwd: join(root, "other") }, entries: [] },
    ]
  )
  mkdirSync(join(root, "other"))
  const copy = join(root, "copy.sqlite")
  await copyDatabase(join(root, "smith", "smith.sqlite"), copy)
  const db = openCopy(copy)
  t.after(() => db.close())
  const found = readSmith(db, join(root, "smith"))
  assert.deepEqual(
    found.agents.map(({ id, name, folder }) => [id, name, folder]),
    [
      [1, "Renamed", app],
      // Its worktree is gone, so it works in the project.
      [2, "Fork", app],
      [5, "Sub", app],
      [6, "Agent s6", join(root, "other")],
    ]
  )
  assert.equal(found.agents[0].model, "openai-codex/gpt-9")
  assert.deepEqual(found.agents[0].todos, [{ text: "One", status: "active" }])
  // A fork has what was said before it, and nothing that came after.
  assert.deepEqual(
    [...conversation(db, 2)].map(({ id }) => id),
    [11, 21]
  )
  const some = plan(found, {})
  assert.deepEqual(some.missing, ["/gone"])
  assert.equal(some.left, 1)
  assert.deepEqual(
    some.chosen.map(({ folder, agents }) => [folder, agents.length]),
    [[app, 3]]
  )
  assert.equal(some.chosen[0].agents.at(-1).name, "Fork")
  assert.equal(plan(found, { all: true }).left, 0)
})

test("import options", () => {
  assert.equal(importArgs(["--help"]), null)
  assert.equal(importArgs(["extra"]), null)
  assert.throws(() => importArgs(["--force"]))
  const { from, dir, all, dry } = importArgs(["--from", "/a", "--dir", "/b"])
  assert.deepEqual([from, dir, all, dry], ["/a", "/b", false, false])
})
