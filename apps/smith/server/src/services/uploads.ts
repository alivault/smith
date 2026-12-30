import { randomUUID } from "node:crypto"
import { createWriteStream } from "node:fs"
import { mkdir, readdir, rm, stat } from "node:fs/promises"
import type { IncomingMessage } from "node:http"
import { basename, join } from "node:path"
import { Transform } from "node:stream"
import { pipeline } from "node:stream/promises"

import { ApiError, badRequest } from "../http.ts"

export const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024
const KEEP_MS = 30 * 24 * 60 * 60 * 1000

export function safeUploadName(name: string) {
  const clean = basename(name.replace(/\\/g, "/"))
    .replace(/[^\w.+-]+/g, "-")
    .replace(/^[.-]+/, "")
    .slice(0, 120)
  return clean || "file"
}

async function pruneUploads(root: string, now = Date.now()) {
  let entries: string[]
  try {
    entries = await readdir(root)
  } catch {
    return
  }
  await Promise.all(
    entries.map(async (entry) => {
      const path = join(root, entry)
      try {
        const info = await stat(path)
        if (now - info.mtimeMs > KEEP_MS)
          await rm(path, { recursive: true, force: true })
      } catch {}
    })
  )
}

export async function saveUpload(
  dataDir: string,
  name: string,
  body: IncomingMessage
) {
  const declared = Number(body.headers["content-length"])
  if (Number.isFinite(declared) && declared > MAX_UPLOAD_BYTES)
    throw new ApiError(413, "The file is larger than 1 GB")
  const root = join(dataDir, "uploads")
  void pruneUploads(root)
  const dir = join(root, randomUUID())
  await mkdir(dir, { recursive: true })
  const path = join(dir, safeUploadName(name))
  let size = 0
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length
      if (size > MAX_UPLOAD_BYTES)
        callback(new ApiError(413, "The file is larger than 1 GB"))
      else callback(null, chunk)
    },
  })
  try {
    await pipeline(body, limit, createWriteStream(path, { flags: "wx" }))
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    if (error instanceof ApiError) throw error
    throw badRequest(
      `Could not save the file: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  return path
}
