// What is news about an agent's turn, for the notices on a page and for a push
// to a phone alike.

/** What is read of a session's row in a list. */
export type TurnRow = {
  readonly row: string
  readonly name: string
  readonly attention: string
  readonly summary: Readonly<Record<string, unknown>> | null
}
export type Turn<R extends TurnRow = TurnRow> = {
  readonly row: R
  readonly outcome: "finished" | "failed"
  /** When its answer came. A failure has the time of the answer before it. */
  readonly at: number
}
type Known = { at: number; failed: boolean }

const answered = (row: TurnRow) => {
  const at = row.summary?.answeredAt
  return typeof at === "number" ? at : 0
}
const failed = (row: TurnRow) => row.attention === "failed"
/** Also while a subagent works: its report brings the agent back. */
const works = (row: TurnRow) =>
  row.attention === "working" ||
  row.summary?.run === "busy" ||
  Number(row.summary?.busy ?? 0) > 0

const most = 500

/**
 * Tells of each turn once, when the agent stops working. Not for each answer:
 * with messages in its queue an agent goes on after one. And not while a timer
 * or a job of its own will bring it back (`waiting`).
 */
export class Turns<R extends TurnRow> {
  readonly #known = new Map<string, Known>()
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>()
  readonly #waiting: (row: R) => Promise<boolean>
  readonly #tell: (turn: Turn<R>) => void
  readonly #settle: number
  #rows = new Map<string, R>()
  #newest: number | undefined
  #ended = false

  constructor(options: {
    waiting: (row: R) => Promise<boolean>
    tell: (turn: Turn<R>) => void
    /** How long an agent has to be still. Between two messages it is briefly. */
    settle?: number
  }) {
    this.#waiting = options.waiting
    this.#tell = options.tell
    this.#settle = options.settle ?? 1000
  }

  /** The rows as they are now. The first ones are history. */
  take(rows: readonly R[]) {
    if (this.#ended) return
    const first = this.#newest === undefined
    const newest = this.#newest ?? 0
    this.#rows = new Map(rows.map((row) => [row.row, row]))
    for (const row of rows) {
      const at = answered(row)
      this.#newest = Math.max(this.#newest ?? 0, at)
      const known = this.#known.get(row.row)
      if (!known) {
        // One that comes into the list later may be old: a longer list, or
        // access that was just given.
        this.#know(row.row, {
          at: first || at <= newest ? at : newest,
          failed: failed(row),
        })
      } else if (works(row)) known.failed = false
      if (this.#news(row) && !this.#timers.has(row.row)) this.#wait(row.row)
    }
    this.#newest ??= 0
  }
  end() {
    this.#ended = true
    for (const timer of this.#timers.values()) clearTimeout(timer)
    this.#timers.clear()
  }

  #know(id: string, known: Known) {
    this.#known.set(id, known)
    if (this.#known.size > most)
      this.#known.delete(this.#known.keys().next().value!)
  }
  #news(row: R): Turn<R> | undefined {
    const known = this.#known.get(row.row)
    if (!known || works(row)) return
    const at = answered(row)
    if (failed(row))
      return known.failed ? undefined : { row, outcome: "failed", at }
    // The person stopped it, and knows.
    if (row.summary?.run === "stopped") {
      known.at = Math.max(known.at, at)
      return
    }
    return at > known.at ? { row, outcome: "finished", at } : undefined
  }
  #wait(id: string) {
    this.#timers.set(
      id,
      setTimeout(() => void this.#settled(id), this.#settle)
    )
  }
  async #settled(id: string) {
    const current = () => {
      const row = this.#rows.get(id)
      return row && this.#news(row)
    }
    const before = current()
    const waiting =
      before?.outcome === "finished" &&
      (await this.#waiting(before.row).catch(() => false))
    this.#timers.delete(id)
    if (this.#ended) return
    const turn = current()
    if (!turn) return
    // Another answer came while we asked. Ask again about that one.
    if (turn.at !== before?.at || turn.outcome !== before.outcome)
      return this.#wait(id)
    this.#know(id, { at: turn.at, failed: turn.outcome === "failed" })
    if (!waiting) this.#tell(turn)
  }
}
