const MIN_COMPACT_LIMIT = 10_000
const COMMON_LIMITS = [50_000, 100_000, 150_000, 200_000, 400_000, 600_000]
const MAX_SHARE_OF_WINDOW = 0.8
const SHOWN_LIMITS = 3

export function commonCompactLimits(contextWindow: number) {
  return COMMON_LIMITS.filter(
    (limit) => limit <= contextWindow * MAX_SHARE_OF_WINDOW
  ).slice(-SHOWN_LIMITS)
}

export function parseCompactLimit(value: string): number | string {
  const text = value.trim()
  if (!text) return 0
  const match = /^(\d+(?:\.\d+)?)\s*([km]?)$/i.exec(text)
  if (!match) return "Type a token count, for example 200k."
  const unit = match[2].toLowerCase()
  const factor = unit === "m" ? 1_000_000 : unit === "k" ? 1_000 : 1
  const tokens = Math.round(Number(match[1]) * factor)
  return tokens > 0 && tokens < MIN_COMPACT_LIMIT ? "Type 10k or more." : tokens
}

export function formatCompactLimit(tokens: number) {
  if (tokens <= 0) return ""
  if (tokens % 1_000_000 === 0) return `${tokens / 1_000_000}M`
  if (tokens % 1_000 === 0) return `${tokens / 1_000}k`
  return String(tokens)
}
