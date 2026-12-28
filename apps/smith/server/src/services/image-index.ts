/**
 * An index of the images in conversations, for the Images plugin.
 *
 * It answers "which images does this conversation have" without the image
 * data: one real conversation has 291 MB of it. For each image it keeps where
 * it is (entry and index, as in `imagePath` of `core/items.ts`), where it
 * comes from, its size in pixels, and for each user message its first text.
 *
 * The index is its own SQLite file, `<data>/image-index.sqlite`, so it never
 * changes the durable database, and it can be deleted at any time: it builds
 * again. As the search index, it reads the durable database through its own
 * read-only connection. It reads a conversation when somebody first asks for
 * it, one record at a time and in short steps, and later only the entries
 * that are new.
 *
 * Rows belong to the conversation that wrote the entry. A fork (also the
 * replacement after an edit of a message) shares the entries before its fork
 * point, so it needs no new rows for them.
 */
import { mkdirSync, rmSync } from "node:fs"
import { dirname } from "node:path"
import { DatabaseSync, type StatementSync } from "node:sqlite"

import type { EntryRecord } from "@earendil-works/pi-durable"

import {
  detailsImage,
  isUserInputEntry,
  messageImages,
  messageText,
} from "../core/items.ts"
import { imageSize } from "./image-size.ts"

/** Change it when the rows change: a new version builds the index again. */
const INDEX_VERSION = 1
/** The longest time of one indexing step, before it lets other work run. */
const STEP_MS = 25
/** How much of a user message the index keeps. */
const TEXT_CHARS = 2000

export type IndexedImage = {
  /** The history entry of the image. IDs only grow, over all conversations. */
  entry: number
  /** Its index in the entry, or `details` (see `imagePath`). */
  index: string
  conversation: number
  /** The message of a user has it, or a tool result. */
  kind: "user" | "tool"
  tool?: string
  /** The `path` argument of the tool call, as the agent wrote it. */
  path?: string
  title?: string
  at?: number
  mimeType: string
  width?: number
  height?: number
}

/** A user message: the start of a group of images. */
export type IndexedRequest = { entry: number; text: string; at?: number }

/** A part of a history: the entries of a conversation up to `upTo`. */
type Segment = { conversation: number; upTo: number }

type Message = Parameters<typeof messageImages>[0]

const REQUEST_COLUMNS = "entry, text, at"
const IMAGE_COLUMNS =
  'entry, idx AS "index", conversation, kind, tool, path, title, at, mime AS mimeType, width, height'

/** A row without its empty columns. */
function present<T>(row: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== null)
  ) as T
}

export class ImageIndex {
  readonly #file: string
  readonly #source: string
  readonly #running = new Map<number, Promise<void>>()
  #db: DatabaseSync | undefined
  #durable: DatabaseSync | undefined
  #closed = false

  /**
   * @param file the index file, for example `<data>/image-index.sqlite`
   * @param source the durable database
   */
  constructor(file: string, source: string) {
    this.#file = file
    this.#source = source
  }

  /** Both databases; the first use opens them. */
  #open() {
    if (this.#closed) throw new Error("The image index is closed")
    if (this.#db && this.#durable)
      return { db: this.#db, durable: this.#durable }
    mkdirSync(dirname(this.#file), { recursive: true })
    let db = new DatabaseSync(this.#file)
    const version = (
      db.prepare("PRAGMA user_version").get() as { user_version: number }
    ).user_version
    if (version !== 0 && version !== INDEX_VERSION) {
      db.close()
      for (const suffix of ["", "-wal", "-shm"])
        rmSync(this.#file + suffix, { force: true })
      db = new DatabaseSync(this.#file)
    }
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA user_version = ${INDEX_VERSION};
      CREATE TABLE IF NOT EXISTS progress (
        conversation INTEGER PRIMARY KEY,
        last_entry INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS images (
        conversation INTEGER NOT NULL,
        entry INTEGER NOT NULL,
        idx TEXT NOT NULL,
        kind TEXT NOT NULL,
        tool TEXT,
        path TEXT,
        title TEXT,
        at INTEGER,
        mime TEXT NOT NULL,
        width INTEGER,
        height INTEGER,
        PRIMARY KEY (conversation, entry, idx)
      ) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS images_by_entry ON images (entry);
      CREATE TABLE IF NOT EXISTS requests (
        conversation INTEGER NOT NULL,
        entry INTEGER NOT NULL,
        text TEXT NOT NULL,
        at INTEGER,
        PRIMARY KEY (conversation, entry)
      ) WITHOUT ROWID;
    `)
    this.#db = db
    this.#durable = new DatabaseSync(this.#source, { readOnly: true })
    return { db, durable: this.#durable }
  }

  /**
   * The history of a conversation as segments, the newest first: its own
   * entries, then those of each conversation before its fork point.
   */
  segments(conversation: number): Segment[] {
    const parent = this.#open().durable.prepare(
      `SELECT json_extract(record, '$.parent.conversationId') AS conversation,
        json_extract(record, '$.parent.at') AS at
      FROM conversations WHERE id = ?`
    )
    const segments: Segment[] = []
    const seen = new Set<number>()
    let next: Segment | undefined = {
      conversation,
      upTo: Number.MAX_SAFE_INTEGER,
    }
    while (next && !seen.has(next.conversation)) {
      seen.add(next.conversation)
      segments.push(next)
      const row = parent.get(next.conversation) as
        | { conversation: number | null; at: number | null }
        | undefined
      next =
        row?.conversation == null || row.at == null
          ? undefined
          : {
              conversation: row.conversation,
              // A fork of a fork can start before the fork point of its parent.
              upTo: Math.min(row.at, next.upTo),
            }
    }
    return segments
  }

  /** The images of a conversation's history, in no order. */
  async images(conversation: number): Promise<IndexedImage[]> {
    return this.#read<IndexedImage>(conversation, "images", IMAGE_COLUMNS)
  }

  /** The user messages of a conversation's history, in no order. */
  async requests(conversation: number): Promise<IndexedRequest[]> {
    return this.#read<IndexedRequest>(conversation, "requests", REQUEST_COLUMNS)
  }

  /** One indexed image, or undefined. */
  image(entry: number, index: string): IndexedImage | undefined {
    const row = this.#open()
      .db.prepare(
        `SELECT ${IMAGE_COLUMNS} FROM images WHERE entry = ? AND idx = ?`
      )
      .get(entry, index)
    return row && present<IndexedImage>(row)
  }

  async #read<T>(conversation: number, table: string, columns: string) {
    const segments = this.segments(conversation)
    for (const segment of segments) await this.#catchUp(segment.conversation)
    const statement = this.#open().db.prepare(
      `SELECT ${columns} FROM ${table} WHERE conversation = ? AND entry <= ?`
    )
    return segments.flatMap((segment) =>
      statement
        .all(segment.conversation, segment.upTo)
        .map((row) => present<T>(row))
    )
  }

  /** Index the new entries of one conversation. */
  #catchUp(conversation: number) {
    const running = this.#running.get(conversation)
    if (running) return running
    const next = this.#fill(conversation).finally(() =>
      this.#running.delete(conversation)
    )
    this.#running.set(conversation, next)
    return next
  }

  async #fill(conversation: number) {
    const { db, durable } = this.#open()
    const newest = durable.prepare(
      "SELECT max(id) AS id FROM entries WHERE conversation_id = ?"
    )
    const target = (newest.get(conversation) as { id: number | null }).id ?? 0
    let last =
      (
        db
          .prepare(
            "SELECT last_entry AS id FROM progress WHERE conversation = ?"
          )
          .get(conversation) as { id: number } | undefined
      )?.id ?? 0
    if (last >= target) return
    // SQLite looks for images in a record, so only the records that can have
    // one, and the user messages, come into the memory of the server. An
    // assistant message has no image, but its tool calls have arguments.
    const records = durable.prepare(`
      SELECT id, CASE
        WHEN json_extract(record, '$.kind') = 'pi.assistant' THEN NULL
        WHEN json_extract(record, '$.kind') IN ('pi.user')
          OR json_extract(record, '$.kind') NOT LIKE 'pi.%'
          OR instr(record, '"image"') > 0 THEN record
        END AS record
      FROM entries WHERE conversation_id = ? AND id > ? AND id <= ? ORDER BY id
    `)
    const call = durable.prepare(`
      SELECT record FROM entries
      WHERE conversation_id = ? AND id < ? AND instr(record, ?) > 0
      ORDER BY id DESC LIMIT 1
    `)
    const insertImage = db.prepare(
      `INSERT OR REPLACE INTO images (entry, idx, conversation, kind, tool, path, title, at, mime, width, height)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    const insertRequest = db.prepare(
      "INSERT OR REPLACE INTO requests (entry, conversation, text, at) VALUES (?, ?, ?, ?)"
    )
    const saveProgress = db.prepare(
      "INSERT OR REPLACE INTO progress (conversation, last_entry) VALUES (?, ?)"
    )
    while (last < target) {
      if (this.#closed) throw new Error("The image index is closed")
      const until = performance.now() + STEP_MS
      let done = true
      db.exec("BEGIN")
      try {
        for (const row of records.iterate(
          conversation,
          last,
          target
        ) as Iterable<{ id: number; record: string | null }>) {
          if (row.record) {
            const entry = JSON.parse(row.record) as EntryRecord
            const request = requestOf(entry)
            if (request)
              insertRequest.run(
                row.id,
                conversation,
                request.text,
                request.at ?? null
              )
            for (const image of imagesOf(entry, (id) =>
              callArguments(call, conversation, row.id, id)
            ))
              insertImage.run(
                row.id,
                image.index,
                conversation,
                image.kind,
                image.tool ?? null,
                image.path ?? null,
                image.title ?? null,
                image.at ?? null,
                image.mimeType,
                image.width ?? null,
                image.height ?? null
              )
          }
          last = row.id
          if (performance.now() > until) {
            done = false
            break
          }
        }
        if (done) last = target
        saveProgress.run(conversation, last)
        db.exec("COMMIT")
      } catch (error) {
        db.exec("ROLLBACK")
        throw error
      }
      if (!done) await new Promise((resolve) => setImmediate(resolve))
    }
  }

  close() {
    this.#closed = true
    this.#durable?.close()
    this.#db?.close()
    this.#durable = undefined
    this.#db = undefined
  }
}

type EntryMessage = {
  timestamp?: number
  toolName?: string
  toolCallId?: string
  details?: unknown
}

function messageOf(entry: EntryRecord) {
  return entry.model?.[0] as (EntryMessage & Message) | undefined
}

function requestOf(entry: EntryRecord) {
  if (!isUserInputEntry(entry)) return undefined
  const message = messageOf(entry)
  return {
    text: messageText(message).trim().slice(0, TEXT_CHARS),
    at: message?.timestamp,
  }
}

/**
 * The images of a user message or a tool result. A tool result can also have
 * an image in its details; that is the same image as in its content, so it
 * counts only when the content has none.
 */
export function imagesOf(
  entry: EntryRecord,
  callArgs: (callId: string) => Record<string, unknown> | undefined = () =>
    undefined
): Array<Omit<IndexedImage, "entry" | "conversation">> {
  const user = isUserInputEntry(entry)
  if (!user && entry.kind !== "pi.tool-result") return []
  const message = messageOf(entry)
  const at = message?.timestamp
  const content = messageImages(message)
  const details =
    user || content.length > 0 ? undefined : detailsImage(message?.details)
  const images = details ? [details] : content
  if (images.length === 0) return []
  const args = user ? undefined : callArgs(message?.toolCallId ?? "")
  const title = (message?.details as { title?: unknown } | undefined)?.title
  return images.map((image, index) => ({
    index: details ? "details" : String(index),
    kind: user ? "user" : "tool",
    ...(message?.toolName ? { tool: message.toolName } : {}),
    ...(typeof args?.path === "string" ? { path: args.path } : {}),
    ...(typeof title === "string" ? { title } : {}),
    ...(at ? { at } : {}),
    mimeType: image.mimeType,
    ...imageSize(image.data),
  }))
}

/** The arguments of a tool call, from the assistant message before `entry`. */
function callArguments(
  call: StatementSync,
  conversation: number,
  entry: number,
  callId: string
) {
  if (!callId) return undefined
  const row = call.get(conversation, entry, JSON.stringify(callId)) as
    | { record: string }
    | undefined
  if (!row) return undefined
  const content = messageOf(JSON.parse(row.record) as EntryRecord)?.content
  if (!Array.isArray(content)) return undefined
  return (
    content as Array<{ type?: string; id?: string; arguments?: unknown }>
  ).find((part) => part.type === "toolCall" && part.id === callId)
    ?.arguments as Record<string, unknown> | undefined
}
