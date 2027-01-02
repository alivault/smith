import {
  closeSync,
  createReadStream,
  fstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
  writeSync,
} from "node:fs"
import { join } from "node:path"
import { open, stat } from "node:fs/promises"
import { createInterface } from "node:readline"

export const LOG_PART_BYTES = 10 * 1024 * 1024

const ESC = String.fromCharCode(27)
const BEL = String.fromCharCode(7)
const ANSI = new RegExp(
  [
    `${ESC}\\[[0-?]*[ -/]*[@-~]`,
    `${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)`,
    `${ESC}[@-Z\\\\-_]`,
  ].join("|"),
  "g"
)

export function plainLine(line: string) {
  const parts = line.replace(ANSI, "").replace(/\r$/, "").split("\r")
  return (parts[parts.length - 1] ?? "").trimEnd()
}

export function plainText(output: string) {
  return output
    .replace(ANSI, "")
    .split("\n")
    .map((line) => plainLine(line))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
}

function checkId(jobId: string) {
  if (!/^[a-z0-9]+$/i.test(jobId)) throw new Error("Invalid job id")
}

export function jobLogPath(dataDir: string, jobId: string) {
  checkId(jobId)
  return join(dataDir, "jobs", `${jobId}.log`)
}

export function jobLogParts(dataDir: string, jobId: string) {
  checkId(jobId)
  const dir = join(dataDir, "jobs")
  return [join(dir, `${jobId}.1.log`), join(dir, `${jobId}.log`)].filter(
    (path) => {
      try {
        return statSync(path).isFile()
      } catch {
        return false
      }
    }
  )
}

export function deleteJobLog(dataDir: string, jobId: string) {
  for (const path of jobLogParts(dataDir, jobId)) {
    try {
      unlinkSync(path)
    } catch {}
  }
}

export class JobLogWriter {
  readonly #path: string
  readonly #older: string
  readonly #partBytes: number
  #fd: number | undefined
  #bytes: number

  constructor(dataDir: string, jobId: string, partBytes = LOG_PART_BYTES) {
    this.#path = jobLogPath(dataDir, jobId)
    this.#older = join(dataDir, "jobs", `${jobId}.1.log`)
    this.#partBytes = partBytes
    mkdirSync(join(dataDir, "jobs"), { recursive: true })
    this.#fd = openSync(this.#path, "a")
    this.#bytes = fstatSync(this.#fd).size
  }

  write(data: string) {
    if (this.#fd === undefined) return
    const buffer = Buffer.from(data)
    if (this.#bytes > 0 && this.#bytes + buffer.length > this.#partBytes)
      this.#rotate()
    try {
      writeSync(this.#fd, buffer)
      this.#bytes += buffer.length
    } catch (error) {
      console.warn("[smith] could not write a job log:", error)
    }
  }

  #rotate() {
    try {
      closeSync(this.#fd!)
      renameSync(this.#path, this.#older)
    } catch (error) {
      console.warn("[smith] could not rotate a job log:", error)
    }
    this.#bytes = 0
    try {
      this.#fd = openSync(this.#path, "a")
    } catch (error) {
      this.#fd = undefined
      console.warn("[smith] could not open a job log:", error)
    }
  }

  end() {
    if (this.#fd === undefined) return
    try {
      closeSync(this.#fd)
    } catch {}
    this.#fd = undefined
  }
}

export function readLogTailRaw(parts: string[], maxBytes: number) {
  const chunks: Buffer[] = []
  let remaining = maxBytes
  let cut = false
  for (let index = parts.length - 1; index >= 0 && remaining > 0; index -= 1) {
    let fd: number | undefined
    try {
      fd = openSync(parts[index]!, "r")
      const size = statSync(parts[index]!).size
      const length = Math.min(size, remaining)
      const buffer = Buffer.alloc(length)
      readSync(fd, buffer, 0, length, size - length)
      chunks.unshift(buffer)
      remaining -= length
      if (length < size || (remaining <= 0 && index > 0)) cut = true
    } catch {
    } finally {
      if (fd !== undefined) closeSync(fd)
    }
  }
  let text = Buffer.concat(chunks).toString("utf8")
  if (cut) {
    const newline = text.indexOf("\n")
    text = newline >= 0 ? text.slice(newline + 1) : ""
  }
  return text
}

export async function readLogTailRawAsync(parts: string[], maxBytes: number) {
  const chunks: Buffer[] = []
  let remaining = maxBytes
  let cut = false
  for (let index = parts.length - 1; index >= 0 && remaining > 0; index -= 1) {
    let file: Awaited<ReturnType<typeof open>> | undefined
    try {
      file = await open(parts[index]!, "r")
      const size = (await file.stat()).size
      const length = Math.min(size, remaining)
      const buffer = Buffer.alloc(length)
      await file.read(buffer, 0, length, size - length)
      chunks.unshift(buffer)
      remaining -= length
      if (length < size || (remaining <= 0 && index > 0)) cut = true
    } catch {
    } finally {
      await file?.close()
    }
  }
  let text = Buffer.concat(chunks).toString("utf8")
  if (cut) {
    const newline = text.indexOf("\n")
    text = newline >= 0 ? text.slice(newline + 1) : ""
  }
  return text
}

export async function readLogTailLines(
  parts: string[],
  count: number,
  maxBytes = 8 * 1024 * 1024
) {
  let total = 0
  for (const path of parts) {
    try {
      total += (await stat(path)).size
    } catch {}
  }
  let bytes = 64 * 1024
  for (;;) {
    const lines = plainText(await readLogTailRawAsync(parts, bytes))
      .trimEnd()
      .split("\n")
    if (lines.length > count || bytes >= total || bytes >= maxBytes) {
      const selected = lines.slice(-count)
      return selected.length === 1 && selected[0] === "" ? [] : selected
    }
    bytes *= 4
  }
}

export async function scanLogLines(
  parts: string[],
  visit: (line: string, number: number) => boolean | void
) {
  let number = 0
  let blanks = 0
  for (const path of parts) {
    const stream = createReadStream(path, { encoding: "utf8" })
    const reader = createInterface({ input: stream, crlfDelay: Infinity })
    try {
      for await (const raw of reader) {
        const line = plainLine(raw)
        if (line === "") {
          blanks += 1
          if (blanks > 1) continue
        } else blanks = 0
        number += 1
        if (visit(line, number) === false) return number
      }
    } catch {
    } finally {
      reader.close()
      stream.destroy()
    }
  }
  return number
}
