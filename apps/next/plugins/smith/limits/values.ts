// How agents at a place work beside each other: how many subagents run at once
// and which of a project's private files a new worktree gets.
export type Limits = { subagents: number; copy: string[] }
/** `subagents` 0: no limit. */
export const FIRST: Limits = { subagents: 6, copy: [".env*"] }
export const MOST = 50
export const PATTERNS = 20

/** A file name or pattern in the project's top folder: no path. */
export const PATTERN = "^(?!\\.{1,2}$)[^/\\\\\\u0000-\\u001f]{1,100}$"
const valid = new RegExp(PATTERN, "u")

/** ".env, .env.local" as patterns, or why they can't be used. */
export function parsePatterns(text: string): string[] | string {
  const names = [
    ...new Set(
      text
        .split(/[,\n]/)
        .map((name) => name.trim())
        .filter(Boolean)
    ),
  ]
  if (names.length > PATTERNS) return `Use at most ${PATTERNS} patterns.`
  const wrong = names.find((name) => !valid.test(name))
  if (wrong)
    return `“${wrong}” is not a file name. Only files in the project's top folder are copied.`
  return names
}

type Running = { name: string; run: { kind: string } }
/** How long a subagent may take to appear after its start was allowed. */
const GRACE = 30_000

/** Decides whether one more subagent may start, also when several start at once. */
export class Starts {
  /** Allowed, and not in the session's list yet: when, by name. */
  readonly #allowed = new Map<string, number>()
  allow(name: string, rows: readonly Running[], limit: number, now: number) {
    const known = new Set(rows.map((row) => row.name))
    for (const [each, at] of this.#allowed)
      if (known.has(each) || now - at > GRACE) this.#allowed.delete(each)
    const busy = rows.filter(({ run }) => run.kind === "busy").length
    // A tool that is asked again after a restart is still the same start.
    const others = [...this.#allowed.keys()].filter((each) => each !== name)
    const running = busy + others.length
    if (limit > 0 && running >= limit) return { running }
    if (!known.has(name)) this.#allowed.set(name, now)
    return undefined
  }
}
