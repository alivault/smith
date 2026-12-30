import { randomBytes } from "node:crypto"
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  rm,
  rmdir,
  writeFile,
} from "node:fs/promises"
import { join } from "node:path"

import {
  defineExtension,
  hook,
  ToolTask,
  type ConversationId,
  type ToolExecutionResult,
} from "@earendil-works/pi-durable"

import {
  PluginCommandError,
  type SmithPlugin,
  type SmithPluginCommand,
  type SmithPluginServices,
} from "../contract.ts"
import { type StateProvider } from "../toolkit.ts"

export type ScratchEntry = {
  id: string
  name: string
  bytes: number
  lines: number
  createdAt: number
  source?: string
}

const ID = /^x[a-z0-9]{6,12}$/
const ENTRY_FILE = /^(x[a-z0-9]{6,12})\.(txt|json)$/
const CONVERSATION_DIR = /^[1-9][0-9]{0,15}$/

export const SCRATCH_MAX_ENTRIES = 50
export const SCRATCH_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
export const SCRATCH_MIN_AGE_MS = 10 * 60 * 1000
export const SCRATCH_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000

export type ScratchSweep = {
  removedFolders: number
  removedOther: number
  removedEntries: number
  freedBytes: number
}
const SPILL_HEAD_CHARS = 2000
const NEVER_SPILL = new Set(["read", "codemode"])

const NAME_ARGS = [
  "command",
  "query",
  "queries",
  "url",
  "urls",
  "path",
  "pattern",
  "expression",
  "selector",
  "text",
  "goal",
  "message",
] as const

export function spillName(tool: string, args: unknown, max = 60) {
  const record =
    args && typeof args === "object" ? (args as Record<string, unknown>) : {}
  const text = (value: unknown): string | undefined => {
    if (typeof value === "string") return value
    if (Array.isArray(value)) return text(value[0])
    return undefined
  }
  const action = typeof record.action === "string" ? record.action : undefined
  const detail = NAME_ARGS.map((key) => text(record[key])).find(
    (value) => value !== undefined && value.trim() !== ""
  )
  const what = [action, detail]
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
  if (!what) return `${tool} output`
  const short = what.length > max ? `${what.slice(0, max - 1)}…` : what
  return `${tool} · ${short}`
}

export class Scratchpad {
  readonly #root: string

  constructor(dataDir: string) {
    this.#root = join(dataDir, "scratch")
  }

  #dir(conversationId: ConversationId | number) {
    return join(this.#root, String(conversationId))
  }

  static newId() {
    return `x${randomBytes(5).toString("hex").slice(0, 8)}`
  }

  async put(
    conversationId: ConversationId | number,
    content: string,
    options: { id?: string; name?: string; source?: string } = {}
  ): Promise<ScratchEntry> {
    const id = options.id ?? Scratchpad.newId()
    const dir = this.#dir(conversationId)
    await mkdir(dir, { recursive: true })
    const entry: ScratchEntry = {
      id,
      name: (options.name ?? options.source ?? "note").slice(0, 120),
      bytes: Buffer.byteLength(content),
      lines: content.split("\n").length,
      createdAt: Date.now(),
      ...(options.source ? { source: options.source } : {}),
    }
    await writeFile(join(dir, `${id}.txt`), content)
    await writeFile(join(dir, `${id}.json`), JSON.stringify(entry))
    await this.prune(conversationId).catch((error: unknown) =>
      console.warn("[smith] could not prune the scratchpad:", error)
    )
    return entry
  }

  path(conversationId: ConversationId | number, id: string) {
    return join(this.#dir(conversationId), `${id}.txt`)
  }

  async list(conversationId: ConversationId | number) {
    const dir = this.#dir(conversationId)
    const names = await readdir(dir).catch(() => [] as string[])
    const entries: ScratchEntry[] = []
    for (const name of names) {
      if (ENTRY_FILE.exec(name)?.[2] !== "json") continue
      try {
        entries.push(
          JSON.parse(await readFile(join(dir, name), "utf8")) as ScratchEntry
        )
      } catch {}
    }
    return entries.sort((left, right) => left.createdAt - right.createdAt)
  }

  async #find(conversationId: ConversationId | number, id: string) {
    if (!ID.test(id)) return undefined
    const own = this.#dir(conversationId)
    const ownText = await readFile(join(own, `${id}.txt`), "utf8").catch(
      () => undefined
    )
    if (ownText !== undefined) return { dir: own, text: ownText }
    for (const name of await readdir(this.#root).catch(() => [] as string[])) {
      const dir = join(this.#root, name)
      const text = await readFile(join(dir, `${id}.txt`), "utf8").catch(
        () => undefined
      )
      if (text !== undefined) return { dir, text }
    }
    return undefined
  }

  async get(conversationId: ConversationId | number, id: string) {
    return (await this.#find(conversationId, id))?.text
  }

  async delete(conversationId: ConversationId | number, id: string) {
    if (!ID.test(id)) return false
    const dir = this.#dir(conversationId)
    const existed = await readFile(join(dir, `${id}.json`)).then(
      () => true,
      () => false
    )
    await rm(join(dir, `${id}.txt`), { force: true })
    await rm(join(dir, `${id}.json`), { force: true })
    await rmdir(dir).catch(() => undefined)
    return existed
  }

  async clear(conversationId: ConversationId | number) {
    const count = (await this.list(conversationId)).length
    await this.#removeFolder(String(conversationId))
    return count
  }

  async prune(conversationId: ConversationId | number, now = Date.now()) {
    const result = { removedEntries: 0, freedBytes: 0 }
    const dir = this.#dir(conversationId)
    if (!(await isRealDirectory(dir))) return result
    const files = new Map<string, { names: string[]; time: number }>()
    for (const dirent of await readdir(dir, { withFileTypes: true })) {
      const match = ENTRY_FILE.exec(dirent.name)
      if (!match || !dirent.isFile()) continue
      const id = match[1]!
      const path = join(dir, dirent.name)
      const info = await lstat(path).catch(() => undefined)
      if (!info) continue
      let time = info.mtimeMs
      if (match[2] === "json") {
        try {
          const entry = JSON.parse(await readFile(path, "utf8")) as {
            createdAt?: unknown
          }
          if (typeof entry.createdAt === "number") time = entry.createdAt
        } catch {}
      }
      const known = files.get(id)
      if (known) {
        known.names.push(dirent.name)
        if (match[2] === "json") known.time = time
      } else files.set(id, { names: [dirent.name], time })
    }
    const entries = [...files.values()].sort(
      (left, right) => right.time - left.time
    )
    for (const [index, entry] of entries.entries()) {
      const age = now - entry.time
      if (age < SCRATCH_MIN_AGE_MS) continue
      if (index < SCRATCH_MAX_ENTRIES && age <= SCRATCH_MAX_AGE_MS) continue
      for (const name of entry.names) {
        const path = join(dir, name)
        const info = await lstat(path).catch(() => undefined)
        if (!info?.isFile()) continue
        await rm(path, { force: true })
        result.freedBytes += info.size
      }
      result.removedEntries += 1
    }
    if (result.removedEntries > 0) await rmdir(dir).catch(() => undefined)
    return result
  }

  async sweep(
    existing: ReadonlySet<string> | undefined,
    now = Date.now()
  ): Promise<ScratchSweep> {
    const result: ScratchSweep = {
      removedFolders: 0,
      removedOther: 0,
      removedEntries: 0,
      freedBytes: 0,
    }
    if (!(await isRealDirectory(this.#root))) return result
    for (const dirent of await readdir(this.#root, { withFileTypes: true })) {
      if (!dirent.isDirectory() || !CONVERSATION_DIR.test(dirent.name)) {
        const path = join(this.#root, dirent.name)
        const newest = await newestTime(path)
        if (newest === undefined || now - newest <= SCRATCH_MAX_AGE_MS) continue
        const info = await lstat(path).catch(() => undefined)
        const bytes = info?.isDirectory()
          ? await folderBytes(path)
          : (info?.size ?? 0)
        await rm(path, { recursive: true, force: true })
        result.removedOther += 1
        result.freedBytes += bytes
        continue
      }
      const dir = join(this.#root, dirent.name)
      if (existing && !existing.has(dirent.name)) {
        const info = await lstat(dir).catch(() => undefined)
        if (!info?.isDirectory() || now - info.mtimeMs < SCRATCH_MIN_AGE_MS)
          continue
        const bytes = await folderBytes(dir)
        if (await this.#removeFolder(dirent.name)) {
          result.removedFolders += 1
          result.freedBytes += bytes
        }
        continue
      }
      const pruned = await this.prune(Number(dirent.name), now)
      result.removedEntries += pruned.removedEntries
      result.freedBytes += pruned.freedBytes
    }
    return result
  }

  async #removeFolder(name: string) {
    if (!CONVERSATION_DIR.test(name)) return false
    if (!(await isRealDirectory(this.#root))) return false
    const dir = join(this.#root, name)
    if (!(await isRealDirectory(dir))) return false
    await rm(dir, { recursive: true, force: true })
    return true
  }
}

async function isRealDirectory(path: string) {
  const info = await lstat(path).catch(() => undefined)
  return Boolean(info?.isDirectory())
}

async function newestTime(path: string): Promise<number | undefined> {
  const info = await lstat(path).catch(() => undefined)
  if (!info) return undefined
  let newest = info.mtimeMs
  if (!info.isDirectory()) return newest
  const dirents = await readdir(path, { withFileTypes: true }).catch(() => [])
  for (const dirent of dirents) {
    const time = await newestTime(join(path, dirent.name))
    if (time !== undefined && time > newest) newest = time
  }
  return newest
}

async function folderBytes(dir: string): Promise<number> {
  let total = 0
  const dirents = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const dirent of dirents) {
    const path = join(dir, dirent.name)
    if (dirent.isDirectory()) total += await folderBytes(path)
    else if (dirent.isFile())
      total += (await lstat(path).catch(() => undefined))?.size ?? 0
  }
  return total
}

function megabytes(bytes: number) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function resultText(result: ToolExecutionResult) {
  if (!result.output) return undefined
  if (result.output.some((part) => part.type !== "text")) return undefined
  return result.output
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("")
}

export function createScratchpadExtension(
  scratch: Scratchpad,
  spillKb: () => number
) {
  const spill = hook(ToolTask, {
    afterTool: async (call, result, api) => {
      const limitKb = spillKb()
      if (limitKb <= 0 || call.parent || NEVER_SPILL.has(call.name))
        return undefined
      const text = resultText(result)
      if (text === undefined || Buffer.byteLength(text) <= limitKb * 1024)
        return undefined
      const entry = await scratch.put(api.conversationId, text, {
        source: call.name,
        name: spillName(call.name, call.arguments),
      })
      return {
        ...result,
        output: [
          {
            type: "text",
            text: `${text.slice(0, SPILL_HEAD_CHARS)}\n…\n[The full output (${entry.lines} lines, ${entry.bytes} bytes) is in the file ${scratch.path(api.conversationId, entry.id)}. Read more of it with read (offset, limit) or with rg in bash.]`,
          },
        ],
      }
    },
  })

  return defineExtension({
    name: "scratchpad",
    hooks: [spill],
  })
}

function createScratchpadState(
  scratch: Scratchpad
): Omit<StateProvider, "key"> {
  return {
    kinds: [],
    async read(_reader, conversationId) {
      const entries = await scratch.list(conversationId)
      return entries.length > 0 ? entries : undefined
    },
  }
}

function scratchId(body: Record<string, unknown>) {
  return typeof body.id === "string" ? body.id.trim() : ""
}

function createScratchpadCommands(scratch: Scratchpad) {
  const commands = new Map<string, SmithPluginCommand>()
  commands.set("get", {
    readOnly: true,
    async run({ conversationId, body }) {
      const id = scratchId(body)
      if (!id) throw new PluginCommandError("id is required")
      const text = await scratch.get(conversationId, id)
      if (text === undefined)
        throw new PluginCommandError(`No scratch entry ${id}`)
      return { ok: true, id, text }
    },
  })
  commands.set("delete", {
    async run({ conversationId, body }) {
      const all = body.all === true || body.all === 1 || body.all === "1"
      if (all)
        return {
          ok: true,
          deleted: await scratch.clear(conversationId),
        }
      const id = scratchId(body)
      if (!id) throw new PluginCommandError("id or all=1 is required")
      if (!(await scratch.delete(conversationId, id)))
        throw new PluginCommandError(`No scratch entry ${id}`)
      return { ok: true, deleted: 1 }
    },
  })
  return commands
}

function startScratchpadSweep(
  scratch: Scratchpad,
  services: SmithPluginServices
) {
  let stopped = false
  const run = async () => {
    let existing: ReadonlySet<string> | undefined
    try {
      existing = await services.conversations.ids()
    } catch (error) {
      console.warn("[smith] could not read the conversations:", error)
    }
    const result = await scratch.sweep(existing)
    if (!stopped)
      console.log(
        `[smith] scratchpad: freed ${megabytes(result.freedBytes)} (${result.removedFolders} folders of deleted conversations, ${result.removedEntries} old entries, ${result.removedOther} old agent files)`
      )
  }
  const sweep = () =>
    void run().catch((error: unknown) =>
      console.warn("[smith] could not clean the scratchpad:", error)
    )
  sweep()
  const timer = setInterval(sweep, SCRATCH_SWEEP_INTERVAL_MS)
  timer.unref()
  return () => {
    stopped = true
    clearInterval(timer)
  }
}

export const scratchpadPlugin: SmithPlugin = {
  manifest: { id: "scratchpad", title: "Scratchpad", version: "1.0.0" },
  contribute(contributions) {
    const scratch = new Scratchpad(contributions.services.dataDir)
    contributions.extension(
      createScratchpadExtension(scratch, () => {
        const setting = contributions.services.settings.get("scratchSpillKb")
        return typeof setting === "number" && Number.isFinite(setting)
          ? setting
          : 0
      })
    )
    contributions.state(createScratchpadState(scratch))
    for (const [name, command] of createScratchpadCommands(scratch))
      contributions.command(name, command)
    contributions.start((services) => startScratchpadSweep(scratch, services))
  },
}
