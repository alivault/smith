// When a conversation is compacted. Roam only knows how many tokens to keep
// free below a model's window, so a fixed level becomes that for each model.

/** Automatic compaction at a place. `compactAt` 0: near the model's limit. */
export type Compaction = { automatic: boolean; compactAt: number }
export const FIRST: Compaction = { automatic: true, compactAt: 0 }

// Lower than this, the kept recent messages and the instructions already fill
// most of the level, and an agent would compact again after every answer.
export const LOWEST = 40_000
export const HIGHEST = 10_000_000

// The host's own numbers (DEFAULT_COMPACTION_POLICY, held to them by a test).
export const RESERVE = 16_384
export const RECENT = 20_000
export const AHEAD = 32_768

export type Policy = {
  enabled: boolean
  reserveTokens: number
  keepRecentTokens: number
  backgroundTokens: number
}

/** The host's compaction policy for a model with this context window. */
export function policyFor(
  { automatic, compactAt }: Compaction,
  contextWindow: number
): Policy {
  // A smaller window than the level keeps the host's own reserve.
  const fixed = compactAt > 0 && contextWindow - RESERVE > compactAt
  const level = fixed ? compactAt : contextWindow - RESERVE
  return {
    enabled: automatic,
    reserveTokens: fixed ? contextWindow - compactAt : RESERVE,
    // Leave a low level room to work between two compactions.
    keepRecentTokens: fixed ? Math.min(RECENT, Math.floor(level / 4)) : RECENT,
    backgroundTokens: fixed ? Math.min(AHEAD, Math.floor(level / 4)) : AHEAD,
  }
}

/** Where compaction starts, for people: `at` waits for it, `early` does not. */
export function levels(value: Compaction, contextWindow: number) {
  const policy = policyFor(value, contextWindow)
  const at = contextWindow - policy.reserveTokens
  if (!policy.enabled || contextWindow <= 0 || at <= 0) return
  return { at, early: Math.max(0, at - policy.backgroundTokens) }
}

/** "200k", "1.5M" or "200,000" as tokens, empty as 0, anything else nothing. */
export function parseTokens(text: string) {
  const plain = text.trim().replace(/[,_\s]/g, "")
  if (!plain) return 0
  const match = /^(\d+(?:\.\d+)?)([km]?)$/i.exec(plain)
  if (!match) return
  const unit = match[2]!.toLowerCase()
  return Math.round(
    Number(match[1]) * (unit === "m" ? 1_000_000 : unit === "k" ? 1_000 : 1)
  )
}
export function formatTokens(value: number) {
  const [size, unit] =
    value >= 999_500
      ? [1_000_000, "M"]
      : value >= 1_000
        ? [1_000, "K"]
        : [1, ""]
  const digits = unit === "M" ? 2 : value < 10_000 ? 1 : 0
  return `${Number((value / size).toFixed(digits))}${unit}`
}

/** Why a typed level can't be used, in words. */
export function levelProblem(tokens: number | undefined) {
  if (tokens === undefined) return "Type a number of tokens, such as 200K."
  if (tokens && tokens < LOWEST)
    return `Use at least ${formatTokens(LOWEST)}, or leave it empty.`
  if (tokens > HIGHEST) return `Use at most ${formatTokens(HIGHEST)}.`
}
