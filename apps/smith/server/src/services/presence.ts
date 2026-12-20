/** The hub owns the quiet period: a suspended or closed desktop page can't
 * reliably keep a timer alive. New reports carry the age of the last input. */
export const QUIET_PERIOD_MS = 10 * 60_000
/** Legacy clients report only focus and send a heartbeat every 30 seconds. */
export const PRESENCE_TTL_MS = 75_000
const MAX_CLIENTS = 200

export type PresenceStatus = {
  active: number
  lastActiveAt: number
}

export class Presence {
  readonly #now: () => number
  readonly #ttl: number
  /** Expiry in hub time, exclusive. */
  readonly #clients = new Map<string, number>()
  #lastActiveAt = 0

  constructor(options: { now?: () => number; ttlMs?: number } = {}) {
    this.#now = options.now ?? Date.now
    this.#ttl = options.ttlMs ?? PRESENCE_TTL_MS
  }

  report(clientId: string, active: boolean, inputAgeMs?: number) {
    const now = this.#now()
    this.#prune(now)
    if (!active) {
      if (this.#clients.delete(clientId)) this.#lastActiveAt = now
      return
    }
    const at = now - (inputAgeMs ?? 0)
    this.#lastActiveAt = Math.max(this.#lastActiveAt, at)
    const until =
      at + (inputAgeMs === undefined ? this.#ttl + 1 : QUIET_PERIOD_MS)
    // A delayed report must not shorten a newer quiet period.
    if (until <= now || until <= (this.#clients.get(clientId) ?? 0)) return
    this.#clients.delete(clientId)
    this.#clients.set(clientId, until)
    if (this.#clients.size > MAX_CLIENTS)
      this.#clients.delete(this.#clients.keys().next().value!)
  }

  isActive() {
    return this.status().active > 0
  }

  status(): PresenceStatus {
    this.#prune(this.#now())
    return { active: this.#clients.size, lastActiveAt: this.#lastActiveAt }
  }

  #prune(now: number) {
    for (const [id, until] of this.#clients)
      if (now >= until) this.#clients.delete(id)
  }
}
