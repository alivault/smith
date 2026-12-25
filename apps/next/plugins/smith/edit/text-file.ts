import { createHash, randomBytes } from "node:crypto"
import {
  BACKGROUND_CONTEXT,
  type Context,
  invalid,
} from "@earendil-works/pi-roam/v1"
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/server"
import { messages, most } from "./contract.ts"

function refuse(why: string): never {
  throw invalid("args", "file not editable", {
    message: messages.message("refused", why),
  })
}
const versionOf = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex")
const mark = "\ufeff"

/** A text field only knows `\n`. What the file has instead is put back. */
export function decode(bytes: Uint8Array) {
  if (bytes.length > most) refuse("This file is too large to edit here.")
  let whole: string
  try {
    whole = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      bytes
    )
  } catch {
    refuse("This file is not UTF-8 text.")
  }
  if (whole.includes("\0")) refuse("This file is not text.")
  const bom = whole.startsWith(mark)
  const body = bom ? whole.slice(1) : whole
  const windows = body.includes("\r\n")
  // Saving would change lines nobody touched.
  if (/\r(?!\n)/.test(body) || (windows && /(^|[^\r])\n/.test(body)))
    refuse("This file mixes line endings, so it can't be edited here.")
  return {
    text: windows ? body.replaceAll("\r\n", "\n") : body,
    encode: (text: string) =>
      new TextEncoder().encode(
        (bom ? mark : "") + (windows ? text.replaceAll("\n", "\r\n") : text)
      ),
  }
}

export function textFile(env: ExecutionEnv, given: string, ctx: Context) {
  async function find() {
    // The file itself, so that saving through a link keeps the link.
    const real = await env.canonicalPath(given, ctx)
    const info = real.ok ? await env.fileInfo(real.value, ctx) : real
    if (!info.ok) refuse("This file is gone, or can't be read.")
    if (info.value.kind !== "file") refuse("This is not a file.")
    return { ...info.value, path: real.ok ? real.value : given }
  }
  async function read() {
    const { path, size } = await find()
    if (size > most) refuse("This file is too large to edit here.")
    const bytes = await env.readBinaryFile(path, ctx)
    if (!bytes.ok) refuse("This file can't be read.")
    return { path, bytes: bytes.value }
  }
  /** Whole or not at all, with the permissions the file has. */
  async function write(path: string, bytes: Uint8Array) {
    const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"))
    const temp = `${path.slice(0, slash + 1)}.smith-${randomBytes(8).toString("hex")}`
    try {
      const copied = await env.exec(
        ["cp", "-p", path, temp],
        { timeout: 10_000 },
        ctx
      )
      // A folder that takes no new files, or a system without `cp`.
      const direct = !copied.ok || copied.value.exitCode !== 0
      const to = direct ? path : temp
      const written = await env.writeFile(to, bytes, ctx)
      if (!written.ok) refuse("This file can't be written.")
      await env.flushFile(to, ctx)
      if (direct) return
      const moved = await env.renameFile(temp, path, ctx)
      if (!moved.ok) refuse("This file can't be replaced.")
    } finally {
      await env.remove(temp, { force: true }, BACKGROUND_CONTEXT)
    }
  }
  return {
    async stamp() {
      const { mtimeMs, size } = await find()
      return `${mtimeMs}:${size}`
    },
    async open() {
      const { bytes } = await read()
      return { text: decode(bytes).text, version: versionOf(bytes) }
    },
    async save(text: string, version: string, over = false) {
      const { path, bytes } = await read()
      if (!over && versionOf(bytes) !== version)
        return { kind: "changed" as const }
      const next = decode(bytes).encode(text)
      if (next.length > most) refuse("The text is too large to save here.")
      const saved = versionOf(next)
      if (saved !== versionOf(bytes)) await write(path, next)
      return { kind: "saved" as const, version: saved }
    },
  }
}
