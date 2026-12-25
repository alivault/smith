// Reads projects and agents out of Smith, for Smith Next. It works on a copy:
// Smith's own files are only read, and it may keep running meanwhile.
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { backup, DatabaseSync } from "node:sqlite"

/** Smith keeps a document as its state and the changes since (Chord's ops). */
export function apply(state, changes) {
  const box = { state }
  for (const [op, path, a, b, c] of changes) {
    if (op === "r") {
      box.state = path
      continue
    }
    const keys = ["state", ...path]
    const key = keys.pop()
    let place = box
    for (const each of keys) place = place[each]
    if (!Object.hasOwn(Object(place), key) && op !== "s")
      throw new Error("Smith's data has a change to nothing")
    if (op === "s") place[key] = a
    else if (op === "d") delete place[key]
    else if (op === "a") place[key] += a
    else if (op === "t") place[key] = place[key].slice(a)
    else if (op === "p") place[key].splice(a, b, ...c)
    else if (op === "m") place[key] = a.map((from) => place[key][from])
    else throw new Error("Smith's data has a change this version can't read")
  }
  return box.state
}

export async function copyDatabase(from, to) {
  const db = new DatabaseSync(from, { readOnly: true })
  try {
    // All pages in one step: a writer can't make it start over.
    await backup(db, to, { rate: 0x7fffffff })
  } finally {
    db.close()
  }
}

export function openCopy(file) {
  const db = new DatabaseSync(file, { allowExtension: false })
  db.exec(
    "PRAGMA journal_mode=DELETE; PRAGMA trusted_schema=OFF; PRAGMA query_only=ON"
  )
  return db
}

/** The newest state of every document of one kind, by its agent. */
function documents(db, kind) {
  const found = new Map()
  const rows = db.prepare(`SELECT d.id, d.owner_id AS owner, r.kind, r.content
    FROM documents d JOIN document_revisions r ON r.document_id = d.id
    WHERE d.kind = ? AND d.scope_kind = 'conversation' AND d.retired_at IS NULL
      AND r.seq >= (SELECT max(seq) FROM document_revisions
        WHERE document_id = d.id AND kind = 'base')
    ORDER BY d.id, r.seq`)
  for (const row of rows.iterate(kind)) {
    const content = JSON.parse(row.content)
    found.set(
      row.owner,
      row.kind === "base" ? content : apply(found.get(row.owner), content)
    )
  }
  return found
}

const text = (value) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined

/**
 * The projects in Smith's sidebar, in its order, and the agents that Smith
 * lists or keeps in its archive. A subagent comes along only while Smith lists
 * it: its report is in the conversation of the agent that started it.
 */
export function readSmith(db, home, exists = existsSync) {
  const { directories = [] } = JSON.parse(
    readFileSync(join(home, "sidebar.json"), "utf8")
  )
  const states = documents(db, "pi.agent")
  const todos = documents(db, "smith.todo")
  const agents = []
  for (const [id, meta] of documents(db, "smith.session")) {
    const project = text(meta.group) ?? text(meta.cwd)
    if (!project || meta.replacedBy || (meta.parent && meta.archived)) continue
    const state = states.get(id)
    const model = state?.model
    agents.push({
      id,
      project,
      name: text(meta.name) ?? text(meta.firstMessage) ?? `Agent s${id}`,
      archived: meta.archived === true,
      folder: exists(meta.cwd) ? meta.cwd : project,
      at: meta.lastMessageAt ?? meta.modifiedAt ?? meta.createdAt,
      ...(model?.provider && model.modelId
        ? {
            model: `${model.provider}/${model.modelId}`,
            thinking: state.thinkingLevel,
          }
        : {}),
      // Within the limits of the list in Smith Next.
      todos: (todos.get(id)?.items ?? [])
        .filter((item) => text(item.text))
        .slice(0, 100)
        .map((item) => ({
          text: item.text.slice(0, 300),
          status: item.status,
          ...(item.note ? { note: item.note.slice(0, 2000) } : {}),
        })),
    })
  }
  return { projects: directories, agents }
}

/** Its own entries after those it took over from the agent it came from. */
function* entriesOf(db, id, until = Number.MAX_SAFE_INTEGER, seen = new Set()) {
  if (seen.has(id)) throw new Error("A conversation comes from itself")
  seen.add(id)
  const row = db.prepare("SELECT record FROM conversations WHERE id=?").get(id)
  const parent = row && JSON.parse(row.record).parent
  if (parent)
    yield* entriesOf(
      db,
      parent.conversationId,
      Math.min(parent.at, until),
      seen
    )
  const rows = db.prepare(
    "SELECT record FROM entries WHERE conversation_id=? AND id<=? ORDER BY id"
  )
  for (const { record } of rows.iterate(id, until)) yield JSON.parse(record)
}

// Messages that Smith wrote itself, not a person.
const notice =
  /^\[(?:GitHub PR|Job|Message from agent|Profile|Subagent|Timer|Watch)\b/
// Tools that both have, whose cards read what they kept.
const shared = new Set(["bash", "read", "edit", "write", "codemode"])

/**
 * Entries as Smith Next takes them. Left out: Smith's system prompts (an agent
 * gets the ones of Smith Next with its next message) and old bookkeeping.
 */
export function* convert(entries) {
  let open = new Map()
  let last = 0
  // Where a removed entry was: the next one that is kept.
  const gone = []
  const ids = new Map()
  const at = (entry) => entry.model?.[0]?.timestamp ?? last
  function* settle(id) {
    // A step that never ended, such as one Smith is still working on. A model
    // refuses a call without a result.
    for (const [callId, name] of open)
      yield {
        id: `${id}:${callId}`,
        kind: "pi.tool-result",
        data: { diagnostics: [] },
        model: [
          {
            role: "toolResult",
            toolCallId: callId,
            toolName: name,
            content: [
              { type: "text", text: "No result: this step was cut off." },
            ],
            isError: true,
            timestamp: last,
          },
        ],
      }
    open = new Map()
  }
  let end = 0
  for (const entry of entries) {
    end = entry.id
    const message = entry.model?.[0]
    let made
    if (
      entry.kind === "pi.user" ||
      entry.kind === "smith.legacy.custom_message"
    ) {
      const parts =
        typeof message.content === "string"
          ? [{ type: "text", text: message.content }]
          : message.content
      const said = parts
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n")
      made = {
        kind: "said",
        said,
        images: parts.filter((part) => part.type === "image"),
        at: at(entry),
        own: entry.kind === "pi.user" && !notice.test(said),
      }
    } else if (entry.kind === "pi.assistant")
      made = { kind: entry.kind, model: entry.model }
    else if (entry.kind === "pi.tool-result") {
      const { details, ...result } = message
      made = {
        kind: entry.kind,
        data: { diagnostics: [] },
        model: [
          shared.has(result.toolName) && details !== undefined
            ? { ...result, details }
            : result,
        ],
      }
    } else if (entry.kind === "pi.compaction")
      made = { kind: entry.kind, model: entry.model, head: entry.head }
    else if (entry.kind === "smith.legacy.context_edit")
      made = { kind: "smith.legacy.context_edit" }
    if (!made) {
      gone.push(entry.id)
      continue
    }
    if (entry.kind === "pi.tool-result") {
      // Twice, or without its call: a model refuses that too.
      if (!open.delete(message.toolCallId)) {
        gone.push(entry.id)
        continue
      }
    } else if (entry.kind !== "smith.legacy.context_edit")
      yield* settle(entry.id)
    last = at(entry)
    for (const id of gone.splice(0)) ids.set(id, entry.id)
    if (made.head !== undefined) made.head = ids.get(made.head) ?? made.head
    if (entry.edits) made.edits = entry.edits
    if (
      entry.kind === "pi.assistant" &&
      !["error", "aborted"].includes(message.stopReason)
    )
      for (const part of message.content)
        if (part.type === "toolCall") open.set(part.id, part.name)
    yield { id: entry.id, ...made }
  }
  yield* settle(end)
}

export function conversation(db, id) {
  return convert(entriesOf(db, id))
}
