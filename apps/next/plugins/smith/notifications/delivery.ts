// The destination is host configuration only. Never trust a model, page, or
// incoming URL to choose it. Only a literal loopback test server can use HTTP.
export function config(source: unknown) {
  if (
    !source ||
    typeof source !== "object" ||
    !("ntfy" in source) ||
    typeof source.ntfy !== "string"
  )
    throw new Error("Missing ntfy topic")
  const url = new URL(source.ntfy)
  if (
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && url.hostname === "127.0.0.1")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !/^\/[A-Za-z0-9_-]{1,128}$/.test(url.pathname)
  )
    throw new Error("Expected HTTPS ntfy topic URL")
  const quiet =
    "silencePhoneAtComputer" in source && source.silencePhoneAtComputer === true
  return { url: url.href, quiet }
}
export const recentInputMs = 600_000
export class Delivery {
  private activeUntil = 0
  private readonly since: number
  private readonly sent = new Map<string, number>()
  constructor(now = Date.now()) {
    this.since = now
  }
  input(age: number, now = Date.now()) {
    this.activeUntil = Math.max(this.activeUntil, now + recentInputMs - age)
  }
  /** Whether the person used Smith at a computer just now. */
  atComputer(now = Date.now()) {
    return now < this.activeUntil
  }
  /** Whether it is new. A key is told once for each time. */
  isNew(key: string, at: number, now = Date.now()) {
    if (
      at <= this.since ||
      at < now - 300_000 ||
      at <= (this.sent.get(key) ?? 0)
    )
      return false
    this.sent.delete(key)
    this.sent.set(key, at)
    if (this.sent.size > 2048) this.sent.delete(this.sent.keys().next().value!)
    return true
  }
}
