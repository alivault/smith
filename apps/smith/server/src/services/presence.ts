/**
 * Whether the user works at a computer now: a desktop Smith page that is
 * visible, has focus, and got input a short time ago. The page reports to
 * the hub when this changes, and again about every 30 s while it is true
 * (`src/features/smith/desk-presence.ts`).
 *
 * The hub keeps only the time of each client's last "active" report. A
 * report older than `PRESENCE_TTL_MS` does not count, so a closed laptop, a
 * killed tab, or a lost network ends it without a last report. There is no
 * timer: the notifier asks `isActive()` when it sends.
 */

/** A report counts for this long: two heartbeats and some slack. */
export const PRESENCE_TTL_MS = 75_000

/** The most clients the hub keeps; the oldest go first. */
const MAX_CLIENTS = 200

export type PresenceStatus = {
  /** The clients that are active now. */
  active: number
  /** When a client was last known to be active; 0 for never. */
  lastActiveAt: number
}

export class Presence {
  readonly #now: () => number
  readonly #ttl: number
  /** The client ID and the time of its last "active" report. */
  readonly #clients = new Map<string, number>()
  #lastActiveAt = 0

  constructor(options: { now?: () => number; ttlMs?: number } = {}) {
    this.#now = options.now ?? Date.now
    this.#ttl = options.ttlMs ?? PRESENCE_TTL_MS
  }

  /** A client reports that it is active (a heartbeat too) or not. */
  report(clientId: string, active: boolean) {
    const now = this.#now()
    this.#prune(now)
    if (active) {
      this.#clients.delete(clientId)
      this.#clients.set(clientId, now)
      if (this.#clients.size > MAX_CLIENTS) {
        const oldest = this.#clients.keys().next().value
        if (oldest !== undefined) this.#clients.delete(oldest)
      }
      this.#lastActiveAt = now
      return
    }
    // The client was active until now.
    if (this.#clients.delete(clientId)) this.#lastActiveAt = now
  }

  /** Whether a client is active now. */
  isActive() {
    return this.status().active > 0
  }

  status(): PresenceStatus {
    this.#prune(this.#now())
    return { active: this.#clients.size, lastActiveAt: this.#lastActiveAt }
  }

  #prune(now: number) {
    for (const [id, at] of this.#clients) {
      if (now - at <= this.#ttl) continue
      this.#clients.delete(id)
      // An expired client was last known active at its last report.
      this.#lastActiveAt = Math.max(this.#lastActiveAt, at)
    }
  }
}
