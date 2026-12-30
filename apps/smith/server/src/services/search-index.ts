import { mkdirSync, rmSync } from "node:fs"
import { dirname } from "node:path"
import { DatabaseSync, type StatementSync } from "node:sqlite"

import { visiblePartText } from "../core/narration.ts"

const INDEX_VERSION = 2

const TOOL_RESULT_CHARS = 1000
const TOOL_ARGS_CHARS = 300
const BATCH_ROWS = 100
const STEP_MS = 25

export type IndexedKind = "user" | "assistant" | "tool" | "summary"

export type SearchHit = {
  entryId: number
  conversation: number
  kind: IndexedKind
  ts: number | undefined
  snippet: string
  rank: number
}

export type IndexedEntry = {
  entryId: number
  conversation: number
  kind: IndexedKind
  ts: number | undefined
  text: string
}

export const MATCH_START = "\uE000"
export const MATCH_END = "\uE001"

type ContentPart = {
  type?: string
  text?: string
  name?: string
  arguments?: unknown
}

function clip(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max)}…` : text
}

function textOf(content: unknown) {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return (content as ContentPart[])
    .map((part) => (part.type === "text" ? (part.text ?? "") : ""))
    .filter(Boolean)
    .join("\n")
}

function toolCallText(part: ContentPart) {
  const args =
    part.arguments && typeof part.arguments === "object"
      ? (part.arguments as Record<string, unknown>)
      : {}
  const main =
    typeof args.command === "string"
      ? args.command
      : typeof args.code === "string"
        ? args.code
        : JSON.stringify(args)
  return `[${part.name ?? "tool"}] ${clip(main ?? "", TOOL_ARGS_CHARS)}`
}

export function entryRow(
  data: string
): Omit<IndexedEntry, "entryId" | "conversation"> | undefined {
  let record: {
    kind?: string
    tool?: string
    text?: string
    ts?: number
    model?: Array<{ role?: string; content?: unknown; timestamp?: number }>
  }
  try {
    record = JSON.parse(data) as typeof record
  } catch {
    return undefined
  }
  const message = record.model?.[0]
  const ts = message?.timestamp ?? record.ts
  const row = (kind: IndexedKind, text: string) => {
    const trimmed = text.trim()
    return trimmed ? { kind, ts, text: trimmed } : undefined
  }
  switch (record.kind) {
    case "pi.user":
      return row("user", textOf(message?.content))
    case "pi.compaction":
      return row("summary", textOf(message?.content))
    case "pi.assistant": {
      const parts = Array.isArray(message?.content)
        ? (message.content as ContentPart[])
        : []
      return row(
        "assistant",
        parts
          .map((part) =>
            part.type === "toolCall"
              ? toolCallText(part)
              : (visiblePartText(part) ?? "")
          )
          .filter(Boolean)
          .join("\n")
      )
    }
    case "pi.tool-result":
      return row(
        "tool",
        `[${record.tool ?? "tool"} result] ${record.text ?? ""}`
      )
    default:
      return undefined
  }
}

export function matchQuery(
  input: string,
  options: { prefix?: boolean; any?: boolean } = {}
) {
  const terms = [...input.matchAll(/"([^"]*)"|(\S+)/g)]
    .map((match) => (match[1] ?? match[2] ?? "").replace(/"/g, " ").trim())
    .filter((term) => /[\p{L}\p{N}]/u.test(term))
  if (terms.length === 0) return undefined
  return terms
    .map((term, index) => {
      const quoted = `"${term}"`
      const last = index === terms.length - 1
      return options.prefix && last && !/\s/.test(term) ? `${quoted}*` : quoted
    })
    .join(options.any ? " OR " : " ")
}

export class SearchIndex {
  readonly #file: string
  readonly #source: string
  #db: DatabaseSync | undefined
  #durable: DatabaseSync | undefined
  #readBatch: StatementSync | undefined
  #insertRow: StatementSync | undefined
  #insertText: StatementSync | undefined
  #lastEntry = 0
  #running: Promise<void> | undefined
  #timer: NodeJS.Timeout | undefined
  #closed = false
  #error: string | undefined
  #target = 0

  constructor(file: string, source: string) {
    this.#file = file
    this.#source = source
  }

  start() {
    try {
      this.#open()
    } catch (error) {
      this.#error = `Search is not available: ${error instanceof Error ? error.message : String(error)}`
      console.warn(`[smith] ${this.#error}`)
      return
    }
    void this.catchUp()
    this.#timer = setInterval(() => void this.catchUp(), 5000)
    this.#timer.unref()
  }

  #open() {
    mkdirSync(dirname(this.#file), { recursive: true })
    let db = new DatabaseSync(this.#file)
    const version = (() => {
      try {
        return (
          db.prepare("SELECT value FROM state WHERE key = 'version'").get() as
            | { value: number }
            | undefined
        )?.value
      } catch {
        return undefined
      }
    })()
    if (version !== undefined && version !== INDEX_VERSION) {
      db.close()
      for (const suffix of ["", "-wal", "-shm"])
        rmSync(this.#file + suffix, { force: true })
      db = new DatabaseSync(this.#file)
    }
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value ANY);
      CREATE TABLE IF NOT EXISTS entries (
        id INTEGER PRIMARY KEY,
        conversation INTEGER NOT NULL,
        kind TEXT NOT NULL,
        ts INTEGER,
        text TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS entries_by_conversation
        ON entries (conversation, id);
      CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(
        text, content = 'entries', content_rowid = 'id',
        tokenize = 'porter unicode61'
      );
    `)
    db.prepare(
      "INSERT OR REPLACE INTO state (key, value) VALUES ('version', ?)"
    ).run(INDEX_VERSION)
    this.#lastEntry =
      (
        db.prepare("SELECT value FROM state WHERE key = 'last_entry'").get() as
          | { value: number }
          | undefined
      )?.value ?? 0
    this.#insertRow = db.prepare(
      "INSERT OR REPLACE INTO entries (id, conversation, kind, ts, text) VALUES (?, ?, ?, ?, ?)"
    )
    this.#insertText = db.prepare(
      "INSERT INTO entries_fts (rowid, text) VALUES (?, ?)"
    )
    this.#db = db
    this.#durable = new DatabaseSync(this.#source, { readOnly: true })
    this.#readBatch = this.#durable.prepare(`
      SELECT id, conversation_id AS conversation,
        CASE WHEN json_extract(record, '$.kind') = 'pi.tool-result'
          THEN json_object(
            'kind', 'pi.tool-result',
            'tool', json_extract(record, '$.model[0].toolName'),
            'text', substr(json_extract(record, '$.model[0].content[0].text'), 1, ${TOOL_RESULT_CHARS}),
            'ts', json_extract(record, '$.model[0].timestamp'))
          ELSE record END AS data
      FROM entries WHERE id > ? ORDER BY id LIMIT ${BATCH_ROWS}
    `)
  }

  get error() {
    return this.#error
  }

  status() {
    return {
      ready: !this.#error && this.#lastEntry >= this.#target,
      lastEntry: this.#lastEntry,
      newestEntry: this.#target,
      ...(this.#error ? { error: this.#error } : {}),
    }
  }

  catchUp(budgetMs?: number): Promise<void> {
    if (!this.#db || this.#closed) return Promise.resolve()
    const running = (this.#running ??= this.#run().finally(() => {
      this.#running = undefined
    }))
    if (budgetMs === undefined) return running
    return Promise.race([
      running,
      new Promise<void>((resolve) => setTimeout(resolve, budgetMs).unref()),
    ])
  }

  async #run() {
    try {
      await this.#fill()
    } catch (error) {
      console.warn("[smith] search index:", error)
    }
  }

  async #fill() {
    const durable = this.#durable!
    try {
      this.#target =
        (
          durable.prepare("SELECT max(id) AS id FROM entries").get() as {
            id: number | null
          }
        ).id ?? 0
    } catch (error) {
      console.warn("[smith] search index: cannot read entries:", error)
      return
    }
    while (!this.#closed && this.#lastEntry < this.#target) {
      const started = Date.now()
      while (Date.now() - started < STEP_MS && this.#lastEntry < this.#target)
        if (!this.#step()) {
          this.#lastEntry = this.#target
          break
        }
      await new Promise((resolve) => setImmediate(resolve))
    }
  }

  #step() {
    const rows = this.#readBatch!.all(this.#lastEntry) as Array<{
      id: number
      conversation: number
      data: string
    }>
    if (rows.length === 0) return false
    const db = this.#db!
    db.exec("BEGIN")
    try {
      for (const row of rows) {
        const indexed = entryRow(row.data)
        if (!indexed) continue
        this.#insertRow!.run(
          row.id,
          row.conversation,
          indexed.kind,
          indexed.ts ?? null,
          indexed.text
        )
        this.#insertText!.run(row.id, indexed.text)
      }
      this.#lastEntry = rows.at(-1)!.id
      db.prepare(
        "INSERT OR REPLACE INTO state (key, value) VALUES ('last_entry', ?)"
      ).run(this.#lastEntry)
      db.exec("COMMIT")
    } catch (error) {
      db.exec("ROLLBACK")
      throw error
    }
    return true
  }

  search(query: string, limit: number): SearchHit[] {
    if (!this.#db) throw new Error(this.#error ?? "Search is not ready.")
    const rows = this.#db
      .prepare(
        `SELECT e.id AS entryId, e.conversation, e.kind, e.ts,
          snippet(entries_fts, 0, '${MATCH_START}', '${MATCH_END}', '…', 24) AS snippet,
          bm25(entries_fts) AS rank
        FROM entries_fts JOIN entries e ON e.id = entries_fts.rowid
        WHERE entries_fts MATCH ?
        ORDER BY rank LIMIT ?`
      )
      .all(query, limit) as Array<SearchHit & { ts: number | null }>
    return rows.map((row) => ({ ...row, ts: row.ts ?? undefined }))
  }

  entry(entryId: number): IndexedEntry | undefined {
    const row = this.#db
      ?.prepare(
        "SELECT id AS entryId, conversation, kind, ts, text FROM entries WHERE id = ?"
      )
      .get(entryId) as (IndexedEntry & { ts: number | null }) | undefined
    return row ? { ...row, ts: row.ts ?? undefined } : undefined
  }

  around(
    conversation: number,
    entryId: number,
    before: number,
    after: number
  ): IndexedEntry[] {
    const db = this.#db
    if (!db) return []
    const earlier = db
      .prepare(
        "SELECT id AS entryId, conversation, kind, ts, text FROM entries WHERE conversation = ? AND id < ? ORDER BY id DESC LIMIT ?"
      )
      .all(conversation, entryId, before) as unknown as IndexedEntry[]
    const later = db
      .prepare(
        "SELECT id AS entryId, conversation, kind, ts, text FROM entries WHERE conversation = ? AND id >= ? ORDER BY id LIMIT ?"
      )
      .all(conversation, entryId, after + 1) as unknown as IndexedEntry[]
    return [...earlier.reverse(), ...later]
  }

  close() {
    this.#closed = true
    if (this.#timer) clearInterval(this.#timer)
    this.#durable?.close()
    this.#db?.close()
    this.#durable = undefined
    this.#db = undefined
  }
}
