import assert from "node:assert/strict"
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  statSync,
  rmSync,
  readdirSync,
  symlinkSync,
  renameSync,
  chmodSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import test from "node:test"
import { legacy } from "../lib/legacy.mjs"
import { sessions, messages } from "../plugins/smith/archive/config.mjs"

// Only a synthetic, closed fixture. The CLI and page reader must leave both
// the original bytes and the directory containing the snapshot alone.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "smith-legacy-"))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, "data")
  const source = join(root, "exports")
  mkdirSync(dir)
  mkdirSync(source)
  const file = join(source, "private ?#.sqlite")
  const db = new DatabaseSync(file)
  try {
    db.exec(`CREATE TABLE conversations(id INTEGER PRIMARY KEY);
 CREATE TABLE documents(id INTEGER PRIMARY KEY,kind TEXT,scope_kind TEXT,owner_id INTEGER,retired_at INTEGER);
 CREATE TABLE document_revisions(document_id INTEGER,seq INTEGER,kind TEXT,content TEXT,PRIMARY KEY(document_id,seq));
 CREATE TABLE entries(id INTEGER PRIMARY KEY,conversation_id INTEGER,record TEXT);
 WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<101) INSERT INTO conversations SELECT n FROM seq;
 INSERT INTO documents SELECT id,'smith.session','conversation',id,NULL FROM conversations;
 INSERT INTO document_revisions SELECT id,1,'base',json_object('name',CASE id WHEN 1 THEN 'Older thread' WHEN 101 THEN 'token: hiddenvalue' ELSE 'Session '||id END,'cwd','never sent') FROM conversations;
 WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<21) INSERT INTO entries SELECT n,1,'{"kind":"pi.user","model":[{"role":"user","content":"Hello"}]}' FROM seq;`)
  } finally {
    db.close()
  }
  const marker = join(dir, ".smith-next")
  const config = join(dir, "smith-archive.json")
  const invoke = (...args) => legacy([...args, "--dir", dir])
  const attach = () => invoke("attach", file)
  const mark = () => writeFileSync(marker, "alivault.smith\n")
  return { dir, source, file, marker, config, invoke, attach, mark }
}

test("attach/detach only in marked data directory; rejects links and unrelated options", async (t) => {
  const { dir, file, marker, config, invoke, attach, mark } = fixture(t)
  await assert.rejects(attach(), /existing Smith Next/)
  await assert.rejects(invoke("detach"), /existing Smith Next/)
  assert.deepEqual(readdirSync(dir), [])
  writeFileSync(marker, "other")
  await assert.rejects(attach())
  mark()
  for (const args of [
    ["attach"],
    ["detach", file],
    ["attach", file, "--limit", "1"],
    ["attach", file, "--json"],
    ["attach", file, "s2"],
    ["list", file],
  ])
    await assert.rejects(invoke(...args))
  symlinkSync(file, config)
  await assert.rejects(attach(), /private/)
  await assert.rejects(invoke("detach"), /private/)
})

test("signed-in page projections only: versioned batches, no raw search, path or sidecars", async (t) => {
  const { dir, file, config, source, invoke, attach, mark } = fixture(t)
  mark()
  const original = readFileSync(file)
  assert.throws(() => sessions(dir, { query: "" }))
  await attach()
  assert.equal(statSync(config).mode & 0o777, 0o600)
  const first = sessions(dir, { query: "OLDER" })
  assert.deepEqual(first.agents, [])
  assert.equal(first.next, 2)
  const { version } = first
  assert.deepEqual(sessions(dir, { query: "hiddenvalue", version }).agents, [])
  assert.deepEqual(sessions(dir, { query: "s101", version }).agents, [
    { id: "s101", name: "[omitted]", createdAt: 0 },
  ])
  const second = sessions(dir, { query: "older", before: first.next, version })
  assert.deepEqual(second.agents, [
    { id: "s1", name: "Older thread", createdAt: 0 },
  ])
  assert.equal(second.next, null)
  const page = messages(dir, { version, id: "s1" })
  assert.equal(page.messages.length, 20)
  assert.equal(page.next, 20)
  assert.deepEqual(
    messages(dir, { version, id: "s1", after: page.next }).messages,
    [{ id: 21, role: "user", text: "Hello", timestamp: null }]
  )
  assert.ok(!JSON.stringify([first, second, page]).includes(file))
  assert.throws(() => messages(dir, { id: "s1" }))
  assert.throws(() => sessions(dir, { query: "", before: 2 }))
  await attach()
  assert.throws(() => messages(dir, { id: "s1", version }))
  await invoke("detach")
  assert.throws(() => sessions(dir, { query: "" }))
  assert.deepEqual(readFileSync(file), original)
  assert.deepEqual(readdirSync(source), ["private ?#.sqlite"])
  assert.deepEqual(readdirSync(dir), [".smith-next"])
})

test("config permissions, replacement exports and newly present SQLite sidecars fail closed", async (t) => {
  const { dir, file, config, attach, mark } = fixture(t)
  mark()
  await attach()
  const page = () => sessions(dir, { query: "" })
  chmodSync(config, 0o644)
  assert.throws(page)
  chmodSync(config, 0o600)
  writeFileSync(file + "-wal", "")
  assert.throws(page)
  await assert.rejects(attach())
  rmSync(file + "-wal")
  renameSync(file, file + ".old")
  writeFileSync(file, readFileSync(file + ".old"))
  assert.throws(page)
})
