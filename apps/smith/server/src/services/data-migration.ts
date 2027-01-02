import { spawnSync } from "node:child_process"
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"

import { stopPtyHost } from "../pty-host/client.ts"

const LEGACY_NAME = "pico"
const LEGACY_DIR_NAME = `.${LEGACY_NAME}`
const DATA_DIR_NAME = ".smith"
const IN_PROGRESS_FILE = `.migrating-from-${LEGACY_NAME}`
const DONE_FILE = `.migrated-from-${LEGACY_NAME}`
const DATABASE_FILE = "smith.sqlite"

type Log = (message: string) => void

type InProgress = { from: string; to: string; startedAt: string }

export type PathRewriteResult = {
  documents: number
  tasks: number
  files: string[]
}

export function legacyDataDirFor(dataDir: string, home = homedir()) {
  if (resolve(dataDir) !== join(home, DATA_DIR_NAME)) return undefined
  const legacy = join(home, LEGACY_DIR_NAME)
  if (existsSync(dataDir) || !existsSync(legacy)) return undefined
  return legacy
}

export function legacyMigrationInProgress(dataDir: string) {
  return existsSync(join(dataDir, IN_PROGRESS_FILE))
}

export async function moveLegacyDataDir(
  legacy: string,
  dataDir: string,
  log: Log
) {
  const ptyHost = await stopPtyHost(legacy).catch(() => undefined)
  if (ptyHost)
    log(`stopped the old pty-host (pid ${ptyHost}); its terminals ended`)
  const marker = join(legacy, IN_PROGRESS_FILE)
  if (!existsSync(marker)) {
    const state: InProgress = {
      from: legacy,
      to: dataDir,
      startedAt: new Date().toISOString(),
    }
    writeFileSync(marker, `${JSON.stringify(state, null, 2)}\n`)
  }
  try {
    renameSync(legacy, dataDir)
  } catch (error) {
    try {
      unlinkSync(marker)
    } catch {}
    if ((error as NodeJS.ErrnoException).code === "EXDEV")
      throw new Error(
        `Cannot move ${legacy} to ${dataDir}: they are on different file systems, and Smith does not copy the data. Move the folder yourself (mv ${legacy} ${dataDir}), then start Smith again.`
      )
    throw error
  }
  log(`moved ${legacy} to ${dataDir}`)
}

export function finishLegacyMigration(dataDir: string, log: Log) {
  const markerFile = join(dataDir, IN_PROGRESS_FILE)
  const marker = JSON.parse(readFileSync(markerFile, "utf8")) as InProgress
  const from = marker.from
  for (const [old, next] of renameLegacyFiles(dataDir))
    log(`renamed ${old} to ${next}`)
  const database = join(dataDir, DATABASE_FILE)
  if (existsSync(database)) {
    const kinds = renameLegacyKinds(database)
    log(
      `renamed the ${LEGACY_NAME}.* kinds: ${kinds.documents} documents, ${kinds.tasks} tasks, ${kinds.entries} entries`
    )
  }
  const paths = rewriteStoredPaths(dataDir, from, dataDir)
  log(
    `rewrote ${from} paths: ${paths.documents} document revisions, ${paths.tasks} tasks, ${paths.files.length} files`
  )
  for (const result of repairDataDirWorktrees(dataDir))
    log(
      result.ok
        ? `repaired the worktree ${result.path}`
        : `could not repair the worktree ${result.path}: ${result.error}`
    )
  writeFileSync(
    join(dataDir, DONE_FILE),
    `${JSON.stringify(
      { ...marker, finishedAt: new Date().toISOString() },
      null,
      2
    )}\n`
  )
  unlinkSync(markerFile)
  log(`the move from ${from} is done`)
}

function renameLegacyFiles(dataDir: string) {
  const renamed: Array<[string, string]> = []
  for (const name of readdirSync(dataDir)) {
    if (
      !name.startsWith(`${LEGACY_NAME}.`) &&
      !name.startsWith(`${LEGACY_NAME}-`)
    )
      continue
    const next = `smith${name.slice(LEGACY_NAME.length)}`
    if (existsSync(join(dataDir, next))) continue
    renameSync(join(dataDir, name), join(dataDir, next))
    renamed.push([name, next])
  }
  return renamed
}

const KIND_COLUMN = `CASE WHEN substr(kind, 1, 1) = '"'
  THEN '"smith.' || substr(kind, ${LEGACY_NAME.length + 3})
  ELSE 'smith.' || substr(kind, ${LEGACY_NAME.length + 2}) END`
const KIND_COLUMN_MATCH = `(substr(kind, 1, ${LEGACY_NAME.length + 2}) = '"${LEGACY_NAME}.' OR substr(kind, 1, ${LEGACY_NAME.length + 1}) = '${LEGACY_NAME}.')`
const KIND_FIELD = `json_set(record, '$.kind', 'smith.' || substr(json_extract(record, '$.kind'), ${LEGACY_NAME.length + 2}))`
const KIND_FIELD_MATCH = `substr(json_extract(record, '$.kind'), 1, ${LEGACY_NAME.length + 1}) = '${LEGACY_NAME}.'`

function renameLegacyKinds(database: string) {
  return withDatabase(database, (db) => {
    const documents = db
      .prepare(
        `UPDATE documents SET kind = ${KIND_COLUMN}, record = ${KIND_FIELD} WHERE ${KIND_COLUMN_MATCH}`
      )
      .run().changes
    const tasks = db
      .prepare(
        `UPDATE tasks SET kind = ${KIND_COLUMN}, record = ${KIND_FIELD} WHERE ${KIND_COLUMN_MATCH}`
      )
      .run().changes
    const entries = db
      .prepare(
        `UPDATE entries SET record = ${KIND_FIELD} WHERE ${KIND_FIELD_MATCH}`
      )
      .run().changes
    return {
      documents: Number(documents),
      tasks: Number(tasks),
      entries: Number(entries),
    }
  })
}

function withDatabase<T>(database: string, work: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(database)
  try {
    db.exec("PRAGMA busy_timeout = 5000")
    db.exec("BEGIN IMMEDIATE")
    try {
      const result = work(db)
      db.exec("COMMIT")
      return result
    } catch (error) {
      db.exec("ROLLBACK")
      throw error
    }
  } finally {
    db.close()
  }
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

export function replacePathPrefix(text: string, from: string, to: string) {
  const fromJson = JSON.stringify(from).slice(1, -1)
  const toJson = JSON.stringify(to).slice(1, -1)
  if (!text.includes(fromJson)) return text
  const pattern = new RegExp(
    `(?<![\\w.~/-])${escapeRegExp(fromJson)}(?![\\w.-])`,
    "g"
  )
  return text.replace(pattern, () => toJson)
}

export function rewriteStoredPaths(
  dataDir: string,
  from: string,
  to: string
): PathRewriteResult {
  const result: PathRewriteResult = { documents: 0, tasks: 0, files: [] }
  if (resolve(from) === resolve(to)) return result
  const database = join(dataDir, DATABASE_FILE)
  if (existsSync(database))
    withDatabase(database, (db) => {
      const needle = JSON.stringify(from).slice(1, -1)
      const revisions = db
        .prepare(
          "SELECT document_id, seq, content FROM document_revisions WHERE instr(content, ?) > 0"
        )
        .all(needle) as Array<{
        document_id: number
        seq: number
        content: string
      }>
      const updateRevision = db.prepare(
        "UPDATE document_revisions SET content = ? WHERE document_id = ? AND seq = ?"
      )
      for (const row of revisions) {
        const next = replacePathPrefix(row.content, from, to)
        if (next === row.content) continue
        updateRevision.run(next, row.document_id, row.seq)
        result.documents += 1
      }
      const tasks = db
        .prepare(
          "SELECT id, record FROM tasks WHERE status != 'terminal' AND instr(record, ?) > 0"
        )
        .all(needle) as Array<{ id: number; record: string }>
      const updateTask = db.prepare("UPDATE tasks SET record = ? WHERE id = ?")
      for (const row of tasks) {
        const next = replacePathPrefix(row.record, from, to)
        if (next === row.record) continue
        updateTask.run(next, row.id)
        result.tasks += 1
      }
    })
  for (const file of stateJsonFiles(dataDir)) {
    let text: string
    try {
      text = readFileSync(file, "utf8")
    } catch {
      continue
    }
    const next = replacePathPrefix(text, from, to)
    if (next === text) continue
    const temporary = `${file}.${process.pid}.tmp`
    writeFileSync(temporary, next, { mode: statSync(file).mode & 0o777 })
    renameSync(temporary, file)
    result.files.push(file)
  }
  return result
}

function stateJsonFiles(dataDir: string) {
  const files: string[] = []
  const add = (dir: string) => {
    try {
      for (const entry of readdirSync(dir, { withFileTypes: true }))
        if (entry.isFile() && entry.name.endsWith(".json"))
          files.push(join(dir, entry.name))
    } catch {}
  }
  add(dataDir)
  add(join(dataDir, "browser"))
  try {
    for (const entry of readdirSync(join(dataDir, "machines"), {
      withFileTypes: true,
    }))
      if (entry.isDirectory()) add(join(dataDir, "machines", entry.name))
  } catch {}
  return files
}

export function dataDirWorktrees(dataDir: string) {
  const root = join(dataDir, "worktrees")
  const found: Array<{ path: string; gitdir: string }> = []
  let repos: string[]
  try {
    repos = readdirSync(root)
  } catch {
    return found
  }
  for (const repo of repos) {
    let names: string[]
    try {
      names = readdirSync(join(root, repo))
    } catch {
      continue
    }
    for (const name of names) {
      const path = join(root, repo, name)
      try {
        const text = readFileSync(join(path, ".git"), "utf8")
        const match = /^gitdir:\s*(.+)$/m.exec(text)
        if (match) found.push({ path, gitdir: resolve(path, match[1]!.trim()) })
      } catch {}
    }
  }
  return found
}

type RepairResult = { path: string; ok: boolean; error?: string }

function git(cwd: string, args: string[]) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 60_000,
  })
  if (result.error) return { ok: false, error: result.error.message }
  if (result.status !== 0)
    return {
      ok: false,
      error: (result.stderr || result.stdout || "").trim() || "git failed",
    }
  return { ok: true }
}

export function repairDataDirWorktrees(dataDir: string): RepairResult[] {
  return dataDirWorktrees(dataDir).map(({ path }) => ({
    path,
    ...git(path, ["worktree", "repair"]),
  }))
}

function repoOfGitdir(gitdir: string) {
  const marker = `${join("/", ".git", "worktrees")}/`
  const index = gitdir.lastIndexOf(marker)
  if (index >= 0) return gitdir.slice(0, index)
  return dirname(dirname(gitdir))
}

export type MoveProjectResult = PathRewriteResult & {
  from: string
  to: string
  worktrees: RepairResult[]
}

export function moveProjectPaths(
  dataDir: string,
  from: string,
  to: string
): MoveProjectResult {
  const paths = rewriteStoredPaths(dataDir, from, to)
  const real = (path: string) => {
    try {
      return join(realpathSync(dirname(path)), basename(path))
    } catch {
      return path
    }
  }
  const byRepo = new Map<string, string[]>()
  for (const worktree of dataDirWorktrees(dataDir)) {
    let moved = replacePathPrefix(worktree.gitdir, from, to)
    if (moved === worktree.gitdir)
      moved = replacePathPrefix(worktree.gitdir, real(from), real(to))
    if (moved === worktree.gitdir) continue
    const repo = repoOfGitdir(moved)
    byRepo.set(repo, [...(byRepo.get(repo) ?? []), worktree.path])
  }
  const worktrees: RepairResult[] = []
  for (const [repo, list] of byRepo) {
    const result = git(repo, ["worktree", "repair", ...list])
    for (const path of list) worktrees.push({ path, ...result })
  }
  return { from, to, ...paths, worktrees }
}

const PENDING_MOVES_FILE = "pending-project-moves.json"
const MOVE_RESULTS_FILE = "project-moves.json"

type PendingMove = { id: string; from: string; to: string }

function readJsonFile<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T
  } catch {
    return fallback
  }
}

export function queueProjectMove(dataDir: string, from: string, to: string) {
  const file = join(dataDir, PENDING_MOVES_FILE)
  const pending = readJsonFile<PendingMove[]>(file, [])
  const id = `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  pending.push({ id, from, to })
  writeFileSync(file, `${JSON.stringify(pending, null, 2)}\n`)
  return id
}

export function projectMoveResult(dataDir: string, id: string) {
  return readJsonFile<Record<string, MoveProjectResult>>(
    join(dataDir, MOVE_RESULTS_FILE),
    {}
  )[id]
}

export function applyQueuedProjectMoves(dataDir: string, log: Log) {
  const file = join(dataDir, PENDING_MOVES_FILE)
  const pending = readJsonFile<PendingMove[]>(file, [])
  if (!pending.length) return
  const resultsFile = join(dataDir, MOVE_RESULTS_FILE)
  for (const move of pending) {
    const result = moveProjectPaths(dataDir, move.from, move.to)
    logMoveResult(result, log)
    const results = Object.entries(
      readJsonFile<Record<string, MoveProjectResult>>(resultsFile, {})
    ).slice(-9)
    writeFileSync(
      resultsFile,
      `${JSON.stringify(Object.fromEntries([...results, [move.id, result]]), null, 2)}\n`
    )
  }
  unlinkSync(file)
}

export function logMoveResult(result: MoveProjectResult, log: Log) {
  log(
    `moved the project ${result.from} to ${result.to}: ${result.documents} document revisions, ${result.tasks} tasks, ${result.files.length} files${result.files.length ? ` (${result.files.map((file) => basename(file)).join(", ")})` : ""}`
  )
  for (const worktree of result.worktrees)
    log(
      worktree.ok
        ? `repaired the worktree ${worktree.path}`
        : `could not repair the worktree ${worktree.path}: ${worktree.error}`
    )
}
