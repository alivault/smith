// Offline preview only. Never infer a database path or run Smith's migrations.
import { existsSync, lstatSync, realpathSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { pathToFileURL } from "node:url"

export function standalone(file) {
  if (
    typeof file !== "string" ||
    !file.trim() ||
    /^(?:[a-z][\w+.-]*:|[/\\]{2})/i.test(file)
  ) {
    throw new Error(
      "Provide the local path of a standalone Smith SQLite export"
    )
  }
  const path = resolve(file)
  const stat = lstatSync(path)
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    existsSync(join(dirname(path), "server.json")) ||
    ["-wal", "-shm", "-journal"].some((suffix) => existsSync(path + suffix))
  ) {
    throw new Error(
      "Use a standalone SQLite export, not a running Smith database or link"
    )
  }
  return realpathSync(path)
}

function snapshot(file, read) {
  const path = standalone(file)
  // readOnly alone can still create -wal and -shm on a checkpointed WAL database.
  const uri = pathToFileURL(path)
  uri.searchParams.set("immutable", "1")
  const db = new DatabaseSync(uri.href, {
    readOnly: true,
    allowExtension: false,
    defensive: true,
    limits: { attached: 0 },
  })
  try {
    db.exec(
      "PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA temp_store=MEMORY"
    )
    const { count } = db
      .prepare(`SELECT count(*) AS count FROM pragma_table_list
      WHERE schema='main' AND type='table' AND name IN ('documents','document_revisions','entries','conversations')`)
      .get()
    if (count !== 4)
      throw new Error("Not a supported Smith conversation export")
    return read(db)
  } finally {
    db.close()
  }
}

function positive(value, label, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max)
    throw new Error(`Invalid ${label} (expected 1..${max})`)
  return value
}

// Free text is private. Suppress whole messages with likely secrets (including
// multiline keys) rather than attempting to extract safe fragments. This is not
// a guarantee of anonymization. Consumers must render as text, not Markdown.
const credential =
  /(?:password|passwd|passphrase|secret|token|api[ _-]?key|private[ _-]?key|authorization|cookie|bearer\s+|credentials?|ssh-(?:rsa|ed25519)|(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA|AIza|eyJ)[\w.-]{8,}|:\/\/[^\s/]+@)/i
const markup = /<\s*[/!?a-z]|&(?:lt|#0*60|#x0*3c);|(?:javascript|data):/i
function plain(text, max) {
  if (typeof text !== "string") return ""
  const clean = text
    .replace(/[\p{Cc}\p{Cf}]/gu, (char) =>
      char === "\n" || char === "\t" ? char : ""
    )
    .trim()
  if (credential.test(clean) || markup.test(clean)) return "[omitted]"
  return clean.length > max ? clean.slice(0, max) + "…" : clean
}

// AgentMetaDoc is a latest-only document. Project only its name and time;
// never return cwd, firstMessage, provider state, or other document contents.
const agents = `SELECT c.id,
    CASE WHEN octet_length(r.content)<=1048576 AND json_valid(r.content) THEN
      CASE WHEN json_type(r.content,'$.name')='text' THEN json_extract(r.content,'$.name') END
    END AS name,
    CASE WHEN octet_length(r.content)<=1048576 AND json_valid(r.content) THEN json_extract(r.content,'$.createdAt') END AS createdAt
  FROM documents d JOIN conversations c ON c.id=d.owner_id
  LEFT JOIN document_revisions r ON r.document_id=d.id AND r.kind='base'
    AND r.seq=(SELECT max(seq) FROM document_revisions WHERE document_id=d.id)
  WHERE d.kind='smith.session' AND d.scope_kind='conversation' AND d.retired_at IS NULL`

function time(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000
    ? value
    : null
}
function agentView(row) {
  const id = `s${positive(row.id, "agent ID")}`
  return {
    id,
    name: plain(row.name, 160) || id,
    createdAt: time(row.createdAt) ?? 0,
  }
}

/** Newest conversation IDs first. Pass next as before for the next page. */
export function listLegacyAgents(file, { limit = 50, before } = {}) {
  positive(limit, "limit", 200)
  const upper =
    before === undefined
      ? Number.MAX_SAFE_INTEGER
      : positive(before, "before") - 1
  return snapshot(file, (db) => {
    const rows = db
      .prepare(`${agents} AND c.id <= ? ORDER BY c.id DESC LIMIT ?`)
      .all(upper, limit + 1)
    return {
      agents: rows.slice(0, limit).map(agentView),
      next: rows.length > limit ? rows[limit - 1].id : null,
    }
  })
}

function visible(row) {
  const record = JSON.parse(row.record)
  const role =
    record?.kind === "pi.user"
      ? "user"
      : record?.kind === "pi.assistant"
        ? "assistant"
        : null
  const message = Array.isArray(record?.model) ? record.model[0] : null
  if (!role || message?.role !== role || message.redacted) return
  const content = message.content
  const text = plain(
    Array.isArray(content)
      ? content
          .filter(
            (p) =>
              p?.type === "text" && !p.redacted && typeof p.text === "string"
          )
          .map((p) => p.text)
          .join("\n")
      : content,
    16000
  )
  if (text)
    return {
      id: row.id,
      role,
      text,
      timestamp: time(message.timestamp) ?? time(record.ts),
    }
}

/** Local entries in ID order, not branch reconstruction. Pass next as after
 * even on an empty page: bound work when there are many non-chat entries. */
export function readLegacyAgent(file, id, { limit = 50, after } = {}) {
  if (typeof id !== "string" || !/^s[1-9]\d*$/.test(id))
    throw new Error("Expected Smith agent ID like s123")
  const owner = positive(Number(id.slice(1)), "agent ID")
  positive(limit, "limit", 200)
  const start = after === undefined ? 0 : positive(after, "after")
  return snapshot(file, (db) => {
    const row = db.prepare(`${agents} AND c.id = ? LIMIT 1`).get(owner)
    if (!row) throw new Error("Agent not found in this export")
    const messages = []
    let last = start,
      bytes = 0,
      scanned = 0
    // Keep tool results and oversized records out of the JS heap. CASE is
    // lazy, so invalid JSON and large payloads never reach json_extract.
    const entries = db.prepare(`SELECT id, CASE
        WHEN octet_length(record)>1048576 OR typeof(record)!='text' THEN NULL
        WHEN NOT json_valid(record) THEN NULL
        WHEN json_extract(record,'$.kind') IN ('pi.user','pi.assistant') THEN record
      END AS record
      FROM entries WHERE conversation_id=? AND id>? ORDER BY id LIMIT ?`)
    for (const entry of entries.iterate(owner, start, 1001)) {
      if (messages.length === limit || scanned === 1000 || bytes >= 8388608)
        return { agent: agentView(row), messages, next: last }
      last = entry.id
      scanned++
      if (!entry.record) continue
      bytes += Buffer.byteLength(entry.record)
      const message = visible(entry)
      if (message) messages.push(message)
    }
    return { agent: agentView(row), messages, next: null }
  })
}
