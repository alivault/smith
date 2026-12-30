import { execFile } from "node:child_process"
import { existsSync } from "node:fs"
import { totalmem } from "node:os"

export type ScopeLimits = { memoryHigh?: string; memoryMax?: string }

const DEFAULT_HIGH = 0.6
const DEFAULT_MAX = 0.85

let available: Promise<boolean> | undefined
const NO_EXPAND = "--expand-environment=no"
let noExpand = false

function systemdRun() {
  for (const path of ["/usr/bin/systemd-run", "/bin/systemd-run"])
    if (existsSync(path)) return path
  return undefined
}

export function jobScopesAvailable() {
  if (process.env.SMITH_JOB_SCOPES === "0" || process.platform !== "linux")
    return Promise.resolve(false)
  const run = systemdRun()
  if (!run) return Promise.resolve(false)
  const probe = (extra: string[]) =>
    new Promise<boolean>((resolve) => {
      execFile(
        run,
        ["--user", "--scope", "--quiet", "--collect", ...extra, "true"],
        { timeout: 5000 },
        (error) => resolve(!error)
      )
    })
  available ??= probe([NO_EXPAND]).then(async (ok) => {
    noExpand = ok
    return ok || probe([])
  })
  return available
}

export function validSize(value: string) {
  return (
    value === "" ||
    value === "off" ||
    /^\d+(?:\.\d+)?[KMGT]?$|^\d{1,3}%$/i.test(value)
  )
}

function resolveSize(value: string, share: number) {
  if (value === "off") return undefined
  if (value) return value
  return String(Math.floor(totalmem() * share))
}

export function scopeLimits(settings: {
  jobMemoryHigh: string
  jobMemoryMax: string
}): ScopeLimits {
  const high = resolveSize(settings.jobMemoryHigh, DEFAULT_HIGH)
  const max = resolveSize(settings.jobMemoryMax, DEFAULT_MAX)
  return {
    ...(high ? { memoryHigh: high } : {}),
    ...(max ? { memoryMax: max } : {}),
  }
}

export function jobUnit(jobId: string) {
  return `smith-job-${jobId}`
}

export function wrapInScope(
  jobId: string,
  file: string,
  args: string[],
  limits: ScopeLimits
) {
  const run = systemdRun() ?? "systemd-run"
  return {
    file: run,
    args: [
      "--user",
      "--scope",
      "--quiet",
      "--collect",
      `--unit=${jobUnit(jobId)}`,
      ...(noExpand ? [NO_EXPAND] : []),
      ...(limits.memoryHigh ? ["-p", `MemoryHigh=${limits.memoryHigh}`] : []),
      ...(limits.memoryMax ? ["-p", `MemoryMax=${limits.memoryMax}`] : []),
      "--",
      file,
      ...args,
    ],
  }
}

export async function stopScope(jobId: string) {
  if (!(await jobScopesAvailable())) return
  await new Promise<void>((resolve) => {
    execFile(
      "systemctl",
      ["--user", "stop", `${jobUnit(jobId)}.scope`],
      { timeout: 10_000 },
      () => resolve()
    )
  })
}

export function killScope(jobId: string, signal: string) {
  return new Promise<void>((resolve) => {
    execFile(
      "systemctl",
      ["--user", "kill", `--signal=${signal}`, `${jobUnit(jobId)}.scope`],
      { timeout: 5000 },
      () => resolve()
    )
  })
}
