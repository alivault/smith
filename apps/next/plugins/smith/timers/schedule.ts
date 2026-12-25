import {
  checkValue,
  int,
  obj,
  oneOf,
  opt,
  type Static,
  str,
} from "@earendil-works/pi-roam/v1"
import { horizon, id, type TimerRow } from "./contract.ts"

const when = opt(str({ min: 1, max: 64 }))
export const Schedule = obj({
  action: opt(oneOf("create", "list", "cancel")),
  id: opt(id),
  message: opt(str({ min: 1, max: 1024 })),
  label: opt(str({ min: 1, max: 120 })),
  in: when,
  at: when,
  every: when,
  max_runs: opt(int({ min: 1, max: 20 })),
})
type Args = Static<typeof Schedule>
const invalid = () =>
  new Error(
    "Use one of in, at, or every with a message. Times must be 1s to 30d ahead. Repeats need every >=10s and max_runs 1–20 within 30d."
  )
const units: Record<string, number> = {
  ms: 1,
  s: 1000,
  sec: 1000,
  m: 60000,
  min: 60000,
  h: 3600000,
  hr: 3600000,
  d: 86400000,
  w: 604800000,
}
function duration(text: string) {
  const input = text.trim().toLowerCase()
  if (/^\d+(?:\.\d+)?$/.test(input)) return Number(input) * 1000
  let ms = 0,
    end = 0
  for (const part of input.matchAll(
    /(\d+(?:\.\d+)?)\s*(ms|sec|min|hr|s|m|h|d|w)\s*/gy
  )) {
    end = part.index + part[0].length
    ms += Number(part[1]) * units[part[2]!]!
  }
  if (end !== input.length) throw invalid()
  return ms
}
function absolute(text: string) {
  const value = text.trim()
  if (/^\d+$/.test(value)) return Number(value)
  // Require a zone and reject Date.parse's silent rollover of impossible dates.
  if (
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
      value
    )
  )
    throw invalid()
  const day = value.slice(0, 10),
    stamp = Date.parse(day + "T00:00:00Z")
  if (
    !Number.isFinite(stamp) ||
    new Date(stamp).toISOString().slice(0, 10) !== day
  )
    throw invalid()
  return Date.parse(value)
}
export function parse(args: Args, now: number) {
  if (checkValue(Schedule, args) !== undefined) throw invalid()
  if (args.action === "list" && Object.keys(args).length === 1)
    return { action: "list" } as const
  if (
    args.action === "cancel" &&
    args.id !== undefined &&
    Object.keys(args).length === 2
  )
    return { action: "cancel", id: args.id } as const
  const message = args.message?.trim()
  if (
    (args.action && args.action !== "create") ||
    args.id !== undefined ||
    !message ||
    [args.in, args.at, args.every].filter((v) => v !== undefined).length !==
      1 ||
    (args.every !== undefined) !== (args.max_runs !== undefined)
  )
    throw invalid()
  const ms =
    args.at !== undefined
      ? absolute(args.at) - now
      : duration((args.in ?? args.every)!)
  const maxRuns = args.max_runs ?? 1
  if (
    !Number.isSafeInteger(ms) ||
    ms < (args.every ? 10000 : 1000) ||
    ms * maxRuns > horizon
  )
    throw invalid()
  const row: Omit<TimerRow, "id"> = {
    createdAt: now,
    nextAt: now + ms,
    message,
    label: args.label?.trim() || message.slice(0, 120),
    runs: 0,
    maxRuns,
    status: "pending",
    ...(args.every ? { everyMs: ms } : {}),
  }
  return { action: "create", row } as const
}
