/**
 * The label of the hub's own machine (ID `local`): the only source of it.
 *
 * The default is the computer's display name: on macOS the Computer Name
 * (`scutil --get ComputerName`, "MacBook Pro"), not the Local Hostname,
 * which macOS changes to "MacBook-Pro-4" after Bonjour name conflicts. On
 * other systems it is the hostname without `.local` or `.lan`.
 *
 * The user can give the hub its own label (`smith machine rename local`, or
 * the machines palette). It is stored in `<data>/hub.json` as `{ "label" }`,
 * not in `machines.json`, which lists only the SSH machines. An empty label
 * goes back to the default.
 *
 * The CLI imports this module: keep it free of server code.
 */
import { execFile, execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { hostname } from "node:os"
import { dirname, join } from "node:path"

/** The longest label; the same as for an SSH machine. */
export const MAX_LABEL_LENGTH = 64

/** A hostname without the `.local` or `.lan` of the local network. */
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

/** The macOS Computer Name, or undefined (other systems, or an error). */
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

/** `readComputerName` for the CLI, which runs one command and ends. */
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

/** The custom label in a `hub.json`, if any. */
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

/** Write the custom label; undefined removes it. Returns what it stored. */
export function writeCustomLabel(file: string, label: string | undefined) {
  let data: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as unknown
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      data = parsed as Record<string, unknown>
  } catch {
    // A missing or bad file starts again.
  }
  const trimmed = label?.trim().slice(0, MAX_LABEL_LENGTH) || undefined
  if (trimmed) data.label = trimmed
  else delete data.label
  mkdirSync(dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`)
  renameSync(temporary, file)
  return trimmed
}

/** The hub's label, read from its data directory. For the CLI. */
export function localMachineLabelSync(dataDir: string) {
  return (
    readCustomLabel(hubFile(dataDir)) ??
    readComputerNameSync() ??
    plainHostname()
  )
}

/** How often a running server reads the computer name again. */
export const NAME_CHECK_MS = 60_000

/** The computer name now: the Computer Name on macOS, else the hostname. */
export async function readDefaultName() {
  return (await readComputerName()) ?? plainHostname()
}

/**
 * The hub's label in a running server. Services keep this object and call
 * `label()` each time, so a rename applies at once.
 *
 * The user can rename the computer while the server runs, so it reads the
 * computer name again every `NAME_CHECK_MS` (one `scutil` call, off the hot
 * path; `label()` stays a plain read). When the label changes, the
 * listeners hear it.
 */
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
    /** Reads the computer name; tests give their own. */
    readName?: () => Promise<string | undefined>
  }) {
    this.#file = options.file
    this.#computerName = options.computerName
    this.#readName = options.readName ?? readDefaultName
    this.#custom = readCustomLabel(this.#file)
  }

  /** Read the computer name, and again every `NAME_CHECK_MS`. */
  static async load(dataDir: string) {
    const label = new LocalMachineLabel({ file: hubFile(dataDir) })
    await label.refresh()
    label.watch()
    return label
  }

  /** Read the computer name again every `intervalMs`, until `close()`. */
  watch(intervalMs = NAME_CHECK_MS) {
    this.close()
    this.#timer = setInterval(() => void this.refresh(), intervalMs)
    // The check must not keep the process alive.
    this.#timer.unref()
  }

  close() {
    if (this.#timer) clearInterval(this.#timer)
    this.#timer = undefined
  }

  /** Read the computer name now; tell the listeners if the label changed. */
  async refresh() {
    const name = await this.#readName().catch(() => undefined)
    if (!name || name === this.#computerName) return
    const before = this.label()
    this.#computerName = name
    if (this.label() !== before) this.#notify()
  }

  /** The label without a custom one. */
  defaultLabel() {
    return this.#computerName ?? plainHostname()
  }

  /** The custom label, if the user gave one. */
  custom() {
    return this.#custom
  }

  label() {
    return this.#custom ?? this.defaultLabel()
  }

  /**
   * Set the custom label; an empty one, or the computer name itself, goes
   * back to the default. It reads the computer name first, so a label equal
   * to a new name stores no custom label.
   */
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
