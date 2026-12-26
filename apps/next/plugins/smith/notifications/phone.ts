import { randomUUID } from "node:crypto"
import {
  lstatSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"
import { config } from "./delivery.ts"

// The host alone supplies a destination. The page can pause the configured
// channel, but never read, rewrite, or select the URL. Keep preferences
// separate so a Web Push-only installation needs no host configuration.
function file(path: string) {
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (!info) return
  if (!info.isFile() || info.size > 8192)
    throw new Error("Invalid notification file")
  return JSON.parse(readFileSync(path, "utf8")) as unknown
}
function destination(dir: string) {
  try {
    const source = file(join(dir, "smith-notifications.json"))
    if (source !== undefined) return config(source)
  } catch {
    console.warn("Smith: invalid smith-notifications.json; ntfy disabled")
  }
}
const names = [
  "silencePhoneAtComputer",
  "ntfyEnabled",
  "turnDone",
  "needsInput",
] as const
type Preferences = { [K in (typeof names)[number]]?: boolean }
function preferences(path: string): Preferences {
  const data = file(path)
  if (data === undefined) return {}
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data) ||
    Object.entries(data).some(
      ([k, v]) =>
        !(names as readonly string[]).includes(k) || typeof v !== "boolean"
    )
  )
    throw new Error("Invalid phone preferences")
  return data
}
export const testBody = "This is a Smith test notification."
export class Phone {
  readonly #target: ReturnType<typeof destination>
  readonly #path: string
  #prefs: Preferences
  constructor(dir: string) {
    this.#path = join(dir, "smith-phone-preferences.json")
    this.#target = destination(dir)
    try {
      this.#prefs = preferences(this.#path)
    } catch {
      console.warn("Smith: invalid phone preferences; ntfy disabled")
      this.#prefs = { ntfyEnabled: false, silencePhoneAtComputer: true }
    }
  }
  status() {
    return {
      silencePhoneAtComputer:
        this.#prefs.silencePhoneAtComputer ?? this.#target?.quiet ?? true,
      turnDone: this.#prefs.turnDone ?? true,
      needsInput: this.#prefs.needsInput ?? true,
      configured: !!this.#target,
      ntfyEnabled: !!this.#target && (this.#prefs.ntfyEnabled ?? true),
    }
  }
  set(setting: keyof Preferences, value: boolean) {
    if (setting === "ntfyEnabled" && !this.#target)
      throw new Error("No ntfy destination")
    const next = { ...this.#prefs, [setting]: value }
    const temp = `${this.#path}.${randomUUID()}`
    try {
      writeFileSync(temp, JSON.stringify(next), { mode: 0o600, flag: "wx" })
      renameSync(temp, this.#path)
      this.#prefs = next
      return this.status()
    } finally {
      rmSync(temp, { force: true })
    }
  }
  async notify(body: string, signal?: AbortSignal) {
    if (!this.#target || !this.status().ntfyEnabled || signal?.aborted)
      return false
    try {
      const timeout = AbortSignal.timeout(5000)
      const response = await fetch(this.#target.url, {
        method: "POST",
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: {
          Title: "Smith",
          "Content-Type": "text/plain; charset=utf-8",
        },
        body,
      })
      await response.body?.cancel()
      return response.ok
    } catch {
      return false
    }
  }
}
