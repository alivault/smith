export function timeSpan(ms: number) {
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))}s`
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}m`
  if (ms < 172_800_000) return `${Math.round(ms / 3_600_000)}h`
  return `${Math.round(ms / 86_400_000)}d`
}

export function relativeTime(time: number | undefined, now = Date.now()) {
  if (!time) return ""
  const delta = time - now
  const unit = timeSpan(Math.abs(delta))
  return delta >= 0 ? `in ${unit}` : `${unit} ago`
}

export function timeAgo(time: number | undefined, now = Date.now()) {
  return relativeTime(time && Math.min(time, now - 1), now)
}
