// What a subscription still allows, from the provider's own usage answer. Only
// known numbers are taken from it, and nothing else is passed on.

/** `at`: when it starts anew. `seconds`: how long it lasts. */
export type Window = {
  label: string
  used: number
  at?: number
  seconds?: number
  /** A limit of one model only. */
  model?: string
}
const HOURS = 3600
const FIVE = 5 * HOURS
const WEEK = 7 * 24 * HOURS

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
const percent = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.min(100, value))
    : undefined
/** Seconds or a date, as milliseconds. */
function time(value: unknown) {
  const at =
    typeof value === "number"
      ? value * 1000
      : typeof value === "string"
        ? Date.parse(value)
        : NaN
  return Number.isFinite(at) && at > 0 ? Math.round(at) : undefined
}
function made(
  label: string,
  used: number,
  at: number | undefined,
  seconds?: number,
  model?: string
): Window {
  return {
    label,
    used,
    ...(at ? { at } : {}),
    ...(at && seconds ? { seconds } : {}),
    ...(model ? { model } : {}),
  }
}

export function anthropicWindows(answer: unknown): Window[] {
  const value = record(answer)
  const found: Window[] = []
  for (const [key, label, seconds] of [
    ["five_hour", "5h", FIVE],
    ["seven_day", "Week", WEEK],
  ] as const) {
    const each = record(value[key])
    const used = percent(each.utilization)
    if (used !== undefined)
      found.push(made(label, used, time(each.resets_at), seconds))
  }
  for (const item of Array.isArray(value.limits) ? value.limits : []) {
    const limit = record(item)
    const name = record(record(limit.scope).model).display_name
    const used = percent(limit.percent_precise) ?? percent(limit.percent)
    if (typeof name !== "string" || !name.trim() || used === undefined) continue
    const model = name.trim().slice(0, 60)
    const weekly = String(limit.kind).startsWith("weekly")
    found.push(
      made(
        `${model} ${weekly ? "week" : "limit"}`,
        used,
        time(limit.resets_at),
        weekly ? WEEK : undefined,
        model
      )
    )
  }
  return found.slice(0, 12)
}

export function codexWindows(answer: unknown): Window[] {
  const limits = record(record(answer).rate_limit)
  const found: Window[] = []
  for (const [key, label, usual] of [
    ["primary_window", "5h", FIVE],
    ["secondary_window", "Week", WEEK],
  ] as const) {
    if (!limits[key]) continue
    const each = record(limits[key])
    const used = percent(each.used_percent)
    if (used === undefined) continue
    const length = each.limit_window_seconds
    const seconds = typeof length === "number" && length > 0 ? length : usual
    found.push(made(named(seconds, label), used, time(each.reset_at), seconds))
  }
  return found
}
function named(seconds: number, usual: string) {
  const hours = Math.round(seconds / HOURS)
  if (Math.abs(hours - 5) <= 1) return "5h"
  if (Math.abs(hours - 168) <= 2) return "Week"
  return hours >= 1 && hours < 48 ? `${hours}h` : usual
}

/** The account a Codex sign-in is for, which its requests have to name. */
export function codexAccount(token: string) {
  try {
    const payload = JSON.parse(
      Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")
    )
    const id = record(
      record(payload)["https://api.openai.com/auth"]
    ).chatgpt_account_id
    return typeof id === "string" && /^[\w-]{1,100}$/.test(id) ? id : undefined
  } catch {
    return undefined
  }
}

const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "")
/** The two that matter for an agent: a limit of its own model comes first. */
export function shownWindows(windows: readonly Window[], model: string) {
  const own = windows.find(
    (each) =>
      each.model &&
      each.label.endsWith(" week") &&
      norm(model).includes(norm(each.model))
  )
  const short = windows.find((each) => !each.model && each.label !== "Week")
  const week = own ?? windows.find((each) => each.label === "Week")
  return [short, week].filter((each) => !!each)
}

/** How much of the time has passed. Using more than that is ahead of pace. */
export function passed({ at, seconds }: Window, now: number) {
  if (!at || !seconds) return
  return Math.max(0, Math.min(100, 100 - (at - now) / 10 / seconds))
}
export function resetsIn(at: number | undefined, now: number) {
  if (!at) return
  const minutes = Math.floor((at - now) / 60_000)
  if (minutes < 1) return "now"
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24)
    return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`
  const days = Math.floor(hours / 24)
  return hours % 24 ? `${days}d ${hours % 24}h` : `${days}d`
}
/** After its reset a window is empty until the provider says otherwise. */
export const usedNow = ({ used, at }: Window, now: number) =>
  at && at <= now ? 0 : used
