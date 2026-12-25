// A small Smith data folder with made-up agents, in Smith's own format.
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

const text = (value) => [{ type: "text", text: value }]
export const said = (content, timestamp) => ({
  kind: "pi.user",
  model: [{ role: "user", content, timestamp }],
})
export const answer = (value, timestamp, more = {}) => ({
  kind: "pi.assistant",
  model: [
    {
      role: "assistant",
      content: typeof value === "string" ? text(value) : value,
      api: "openai-completions",
      provider: "local",
      model: "none",
      usage: {
        input: 1,
        output: 1,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "stop",
      timestamp,
      ...more,
    },
  ],
})
export const call = (id, name, args = {}) => ({
  type: "toolCall",
  id,
  name,
  arguments: args,
})
export const result = (id, name, value, timestamp, details) => ({
  kind: "pi.tool-result",
  model: [
    {
      role: "toolResult",
      toolCallId: id,
      toolName: name,
      content: text(value),
      details,
      isError: false,
      timestamp,
    },
  ],
})

/** `agents`: `{ id, meta, changes, model, todos, parent, entries }`. */
export function smithData(home, directories, agents) {
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, "sidebar.json"), JSON.stringify({ directories }))
  const db = new DatabaseSync(join(home, "smith.sqlite"))
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE conversations (id INTEGER PRIMARY KEY, record TEXT);
    CREATE TABLE entries (id INTEGER PRIMARY KEY, conversation_id INTEGER, record TEXT);
    CREATE TABLE documents (id INTEGER PRIMARY KEY, kind TEXT, scope_kind TEXT, owner_id INTEGER, retired_at INTEGER);
    CREATE TABLE document_revisions (document_id INTEGER, seq INTEGER, kind TEXT, content TEXT, PRIMARY KEY (document_id, seq));`)
  let documents = 0
  const document = (kind, owner, base, changes = []) => {
    const id = ++documents
    db.prepare(
      "INSERT INTO documents VALUES (?, ?, 'conversation', ?, NULL)"
    ).run(id, kind, owner)
    const revision = db.prepare(
      "INSERT INTO document_revisions VALUES (?, ?, ?, ?)"
    )
    revision.run(id, 1, "base", JSON.stringify(base))
    changes.forEach((each, i) =>
      revision.run(id, i + 2, "delta", JSON.stringify(each))
    )
  }
  for (const { id, meta, changes, model, todos, parent, entries } of agents) {
    db.prepare("INSERT INTO conversations VALUES (?, ?)").run(
      id,
      JSON.stringify({ id, parent })
    )
    document(
      "smith.session",
      id,
      { createdAt: 1, modifiedAt: 1, firstMessage: "", ...meta },
      changes
    )
    document("pi.agent", id, { model, thinkingLevel: "high" })
    if (todos) document("smith.todo", id, { items: todos })
    for (const entry of entries)
      db.prepare("INSERT INTO entries VALUES (?, ?, ?)").run(
        entry.id,
        id,
        JSON.stringify({ ...entry, conversationId: id })
      )
  }
  db.close()
}
