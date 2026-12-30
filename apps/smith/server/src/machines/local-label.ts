import { execFile, execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { hostname } from "node:os"
import { dirname, join } from "node:path"

export const MAX_LABEL_LENGTH = 64

export function plainHostname(name = hostname()) {
  return name.replace(/\.(local|lan)$/i, "") || name
}

export function hubFile(dataDir: string) {
  return join(dataDir, "hub.json")
}

function computerNameFrom(output: string | undefined) {
  const name = output?.trim()
  return name ? name : undefined
}

export function readComputerName(
  platform: NodeJS.Platform = process.platform
): Promise<string | undefined> {
  if (platform !== "darwin") return Promise.resolve(undefined)
  return new Promise((done) => {
    execFile(
      "/usr/sbin/scutil",
      ["--get", "ComputerName"],
      { timeout: 2000, encoding: "utf8" },
      (error, stdout) => done(error ? undefined : computerNameFrom(stdout))
    )
  })
}

export function readComputerNameSync(
  platform: NodeJS.Platform = process.platform
) {
  if (platform !== "darwin") return undefined
  try {
    return computerNameFrom(
      execFileSync("/usr/sbin/scutil", ["--get", "ComputerName"], {
        timeout: 2000,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      })
    )
  } catch {
    return undefined
  }
}

export function readCustomLabel(file: string) {
  try {
    const data = JSON.parse(readFileSync(file, "utf8")) as unknown
    if (!data || typeof data !== "object") return undefined
    const label = (data as Record<string, unknown>).label
    return typeof label === "string" && label.trim()
      ? label.trim().slice(0, MAX_LABEL_LENGTH)
      : undefined
  } catch {
    return undefined
  }
}

export function writeCustomLabel(file: string, label: string | undefined) {
  let data: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      data = parsed as Record<string, unknown>
  } catch {}
  const trimmed = label?.trim().slice(0, MAX_LABEL_LENGTH) || undefined
  if (trimmed) data.label = trimmed
  else delete data.label
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`)
  renameSync(temporary, file)
  return trimmed
}

export function localMachineLabelSync(dataDir: string) {
  return (
    readCustomLabel(hubFile(dataDir)) ??
    readComputerNameSync() ??
    plainHostname()
  )
}

export const NAME_CHECK_MS = 60_000

export async function readDefaultName() {
  return (await readComputerName()) ?? plainHostname()
}

export class LocalMachineLabel {
  readonly #file: string
  readonly #readName: () => Promise<string | undefined>
  readonly #listeners = new Set<() => void>()
  #computerName: string | undefined
  #custom: string | undefined
  #timer: ReturnType<typeof setInterval> | undefined

  constructor(options: {
    file: string
    computerName?: string
    readName?: () => Promise<string | undefined>
  }) {
    this.#file = options.file
    this.#computerName = options.computerName
    this.#readName = options.readName ?? readDefaultName
    this.#custom = readCustomLabel(this.#file)
  }

  static async load(dataDir: string) {
    const label = new LocalMachineLabel({ file: hubFile(dataDir) })
    await label.refresh()
    label.watch()
    return label
  }

  watch(intervalMs = NAME_CHECK_MS) {
    this.close()
    this.#timer = setInterval(() => void this.refresh(), intervalMs)
    this.#timer.unref()
  }

  close() {
    if (this.#timer) clearInterval(this.#timer)
    this.#timer = undefined
  }

  async refresh() {
    const name = await this.#readName().catch(() => undefined)
    if (!name || name === this.#computerName) return
    const before = this.label()
    this.#computerName = name
    if (this.label() !== before) this.#notify()
  }

  defaultLabel() {
    return this.#computerName ?? plainHostname()
  }

  custom() {
    return this.#custom
  }

  label() {
    return this.#custom ?? this.defaultLabel()
  }

  async set(label: string) {
    await this.refresh()
    const next = label.trim()
    this.#custom = writeCustomLabel(
      this.#file,
      next && next !== this.defaultLabel() ? next : undefined
    )
    this.#notify()
    return this.label()
  }

  subscribe(listener: () => void) {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  #notify() {
    for (const listener of this.#listeners) {
      try {
        listener()
      } catch (error) {
        console.error("[smith] label listener failed:", error)
      }
    }
  }
}
