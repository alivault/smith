import assert from "node:assert/strict"
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import test from "node:test"
import { listLegacyAgents, readLegacyAgent } from "../lib/import/index.mjs"

// Synthetic projection of the durable schema. No Smith server, fixtures from
// user machines, provider credentials, or installed runtime needed.
function fixture(t, seed = () => {}) {
  const dir = mkdtempSync(join(tmpdir(), "smith-export-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, "export ?#%.sqlite")
  const db = new DatabaseSync(file)
  try {
    db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE conversations(id INTEGER PRIMARY KEY);
 CREATE TABLE documents(id INTEGER PRIMARY KEY,kind TEXT,scope_kind TEXT,owner_id INTEGER,retired_at INTEGER);
 CREATE TABLE document_revisions(document_id INTEGER,seq INTEGER,kind TEXT,content TEXT,PRIMARY KEY(document_id,seq));
 CREATE TABLE entries(id INTEGER PRIMARY KEY,conversation_id INTEGER,record TEXT);
 INSERT INTO conversations VALUES (2),(3),(4),(5),(6);
 INSERT INTO documents VALUES (7,'smith.session','conversation',2,NULL),(8,'smith.session','conversation',3,NULL),
 (9,'other','conversation',4,NULL),(10,'smith.session','conversation',5,9),(11,'smith.session','task',6,NULL);
 INSERT INTO document_revisions VALUES (7,1,'base','{"name":"old"}'),(7,2,'base','{"name":"Agent two","createdAt":123,"firstMessage":"hidden","cwd":"hidden"}'),(8,1,'base','{"name":"<img src=hidden>"}');`)
    const insert = db.prepare("INSERT INTO entries VALUES (?,?,?)")
    seed((id, record, owner = 2) =>
      insert.run(
        id,
        owner,
        typeof record === "string" ? record : JSON.stringify(record)
      )
    )
  } finally {
    db.close()
  }
  return { dir, file }
}
const chat = (role, content) => ({
  kind: `pi.${role}`,
  model: [{ role, content }],
})

test("standalone WAL export: sanitized list, keyset pagination, no sidecars or edits", (t) => {
  const { dir, file } = fixture(t)
  const original = readFileSync(file)
  assert.deepEqual(listLegacyAgents(file, { limit: 1 }), {
    agents: [{ id: "s3", name: "[omitted]", createdAt: 0 }],
    next: 3,
  })
  assert.deepEqual(listLegacyAgents(file, { before: 3 }), {
    agents: [{ id: "s2", name: "Agent two", createdAt: 123 }],
    next: null,
  })
  assert.deepEqual(readLegacyAgent(file, "s3").messages, [])
  assert.deepEqual(readFileSync(file), original)
  assert.deepEqual(readdirSync(dir), ["export ?#%.sqlite"])
})

test("only explicit user and assistant text, not other agents, model fields, tools, or thinking", (t) => {
  const { file } = fixture(t, (add) => {
    add(20, chat("user", "hidden"), 3)
    add(21, chat("system", "hidden"))
    add(
      22,
      chat("assistant", [
        { type: "thinking", thinking: "hidden" },
        { type: "toolCall", arguments: { code: "hidden" } },
      ])
    )
    add(23, { ...chat("user", "hello"), ts: 99 })
    add(24, {
      kind: "pi.tool-result",
      model: [{ role: "user", content: "hidden" }],
    })
    add(25, { kind: "pi.user", model: [{ role: "system", content: "hidden" }] })
    add(26, "not JSON")
    add(27, {
      kind: "pi.assistant",
      model: [
        {
          role: "assistant",
          provider: "hidden",
          timestamp: 101,
          content: [
            null,
            { type: "thinking", text: "hidden" },
            { type: "image", data: "hidden" },
            { type: "text", redacted: true, text: "hidden" },
            { type: "text", text: "OK", signature: "hidden" },
            { type: "text", text: "done" },
          ],
        },
      ],
    })
  })
  const first = readLegacyAgent(file, "s2", { limit: 1 })
  assert.deepEqual(first, {
    agent: { id: "s2", name: "Agent two", createdAt: 123 },
    messages: [{ id: 23, role: "user", text: "hello", timestamp: 99 }],
    next: 23,
  })
  const last = readLegacyAgent(file, "s2", { after: first.next })
  assert.deepEqual(last.messages, [
    { id: 27, role: "assistant", text: "OK\ndone", timestamp: 101 },
  ])
  assert.equal(last.next, null)
})

test("omits likely credentials and markup; strips terminal controls and clips long messages", (t) => {
  const { file } = fixture(t, (add) => {
    ;[
      "<script>hidden</script>",
      "Authorization: Bearer hidden",
      "-----BEGIN PRIVATE KEY-----\nhidden",
      "https://user:hidden@example.com",
      "API_KEY=hidden",
      "password: hidden",
      "ghp_hidden1234",
    ].forEach((text, i) => add(20 + i, chat("user", text)))
    add(30, chat("assistant", "\u001b[31mtest\u202e"))
    add(31, chat("user", "a".repeat(17000)))
    add(32, chat("user", "b".repeat(1048576)))
  })
  const { messages } = readLegacyAgent(file, "s2")
  assert.equal(messages.length, 9)
  assert.ok(messages.slice(0, 7).every((m) => m.text === "[omitted]"))
  assert.equal(messages[7].text, "[31mtest")
  assert.equal(messages[8].text.length, 16001)
})

test("empty scan page can continue past tool results", (t) => {
  const { file } = fixture(t, (add) => {
    for (let i = 1; i <= 1000; i++) add(i, { kind: "pi.tool-result" })
    add(1001, chat("user", "found"))
  })
  const page = readLegacyAgent(file, "s2")
  assert.deepEqual(page.messages, [])
  assert.equal(page.next, 1000)
  assert.equal(
    readLegacyAgent(file, "s2", { after: page.next }).messages[0].text,
    "found"
  )
})

test("rejects implicit paths, sidecars, links, other databases and invalid input", (t) => {
  const { dir, file } = fixture(t)
  const missing = join(dir, "missing")
  for (const path of [undefined, "", ":memory:", `file:${file}`, dir, missing])
    assert.throws(() => listLegacyAgents(path))
  const other = join(dir, "other")
  new DatabaseSync(other).close()
  assert.throws(() => listLegacyAgents(other), /supported Smith/)
  assert.equal(readdirSync(dir).length, 2)
  for (const limit of [0, -1, 201, 1.5, "2"])
    assert.throws(() => listLegacyAgents(file, { limit }), /limit/)
  assert.throws(() => listLegacyAgents(file, { before: "1 OR 1" }), /before/)
  assert.throws(() => readLegacyAgent(file, "s2", { after: -1 }), /after/)
  for (const id of ["s2 OR 1=1", "s0", "s4", "s5", "s6", "s9007199254740992"])
    assert.throws(() => readLegacyAgent(file, id))
  symlinkSync(file, missing)
  assert.throws(() => listLegacyAgents(missing), /standalone/)
  writeFileSync(file + "-wal", "")
  assert.throws(() => listLegacyAgents(file), /standalone/)
})
