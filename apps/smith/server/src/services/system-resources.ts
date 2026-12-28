/**
 * How a machine does, in a few numbers for the Machines page of a hub
 * (`GET /api/system/resources`): the CPU load, the memory, the free disk of
 * the data folder, the uptime, and what Smith itself uses. `/api/resources`
 * has the details of one machine.
 *
 * Hub pages ask for it every few seconds, so an answer is used again for
 * `CACHE_MS`, and each part has a time limit: a part that is late (`ps` on a
 * full machine, a disk that does not answer) is not in the answer.
 */
import { readFileSync } from "node:fs"
import { statfs } from "node:fs/promises"
import { cpus, totalmem, uptime } from "node:os"
import { setTimeout as delay } from "node:timers/promises"

import type { Resources } from "./resources.ts"

export type SystemResources = {
  platform: NodeJS.Platform
  arch: string
  /** The name of the system for people, such as "macOS 26.1". */
  system: string
  /** The part of all CPU cores that worked since the last answer, 0 to 1. */
  cpu?: { load: number; cores: number }
  /** Bytes. `available` includes the caches that the system can give back. */
  memory: { total: number; available: number }
  /** Bytes of the disk with Smith's data. */
  disk?: { total: number; free: number }
  /** Seconds since the machine started. */
  uptime: number
  /**
   * What Smith uses: the memory of the server, its terminals, its agent
   * browser and all jobs, in bytes, and how many jobs run.
   */
  smith?: { memory: number; jobs: number }
}

const CACHE_MS = 4000
const PART_TIMEOUT_MS = 1500
/** The CPU load needs two samples; this is the wait for the first answer. */
const FIRST_SAMPLE_MS = 200
/** An older sample would give the average of a long time. */
const SAMPLE_MAX_AGE_MS = 60_000

type CpuSample = { at: number; idle: number; total: number; cores: number }

export function cpuSample(now: number, list = cpus()): CpuSample {
  let idle = 0
  let total = 0
  for (const { times } of list) {
    idle += times.idle
    total += times.user + times.nice + times.sys + times.idle + times.irq
  }
  return { at: now, idle, total, cores: list.length }
}

/** The CPU load between two samples; undefined when nothing was counted. */
export function cpuLoad(before: CpuSample, after: CpuSample) {
  const total = after.total - before.total
  if (total <= 0 || after.cores === 0) return undefined
  const load = 1 - (after.idle - before.idle) / total
  return { load: Math.min(1, Math.max(0, load)), cores: after.cores }
}

/** The memory of Smith and everything it started, and the running jobs. */
export function smithUse(
  resources: Pick<Resources, "server" | "ptyHost" | "jobs" | "browser">
) {
  return {
    memory:
      resources.server.rss +
      (resources.ptyHost?.rss ?? 0) +
      (resources.browser?.rss ?? 0) +
      resources.jobs.reduce((sum, job) => sum + (job.memory ?? 0), 0),
    jobs: resources.jobs.length,
  }
}

function readText(file: string) {
  try {
    return readFileSync(file, "utf8")
  } catch {
    return ""
  }
}

export function systemName(platform: NodeJS.Platform, read = readText): string {
  if (platform === "darwin") {
    const version =
      /<key>ProductVersion<\/key>\s*<string>([^<]+)<\/string>/.exec(
        read("/System/Library/CoreServices/SystemVersion.plist")
      )?.[1]
    return version ? `macOS ${version}` : "macOS"
  }
  if (platform === "linux")
    return (
      /^PRETTY_NAME="?([^"\n]+)"?$/m.exec(read("/etc/os-release"))?.[1] ??
      "Linux"
    )
  if (platform === "win32") return "Windows"
  return platform
}

/** The value, or undefined when it fails or is not there in time. */
async function inTime<T>(value: Promise<T>, ms: number) {
  const stop = new AbortController()
  try {
    return await Promise.race([
      value,
      delay(ms, undefined, { signal: stop.signal, ref: false }),
    ])
  } catch {
    return undefined
  } finally {
    stop.abort()
  }
}

/** The numbers of this machine, read at most once in `CACHE_MS`. */
export function systemResourcesReader(options: {
  dataDir: string
  resources: () => Promise<
    Pick<Resources, "server" | "ptyHost" | "jobs" | "browser">
  >
  now?: () => number
  partTimeoutMs?: number
}): () => Promise<SystemResources> {
  const now = options.now ?? Date.now
  const limit = options.partTimeoutMs ?? PART_TIMEOUT_MS
  let system: string | undefined
  let sample: CpuSample | undefined
  let cached: { at: number; value: Promise<SystemResources> } | undefined

  const cpu = async () => {
    let before = sample
    if (!before || now() - before.at > SAMPLE_MAX_AGE_MS) {
      before = cpuSample(now())
      await delay(FIRST_SAMPLE_MS)
    }
    sample = cpuSample(now())
    return cpuLoad(before, sample)
  }
  const disk = async () => {
    const stats = await statfs(options.dataDir)
    return {
      total: stats.blocks * stats.bsize,
      free: stats.bavail * stats.bsize,
    }
  }
  const read = async (): Promise<SystemResources> => {
    const [load, space, smith] = await Promise.all([
      cpu(),
      inTime(disk(), limit),
      inTime(options.resources().then(smithUse), limit),
    ])
    system ??= systemName(process.platform)
    return {
      platform: process.platform,
      arch: process.arch,
      system,
      ...(load ? { cpu: load } : {}),
      memory: { total: totalmem(), available: process.availableMemory() },
      ...(space && space.total > 0 ? { disk: space } : {}),
      uptime: Math.round(uptime()),
      ...(smith ? { smith } : {}),
    }
  }

  return () => {
    if (!cached || now() - cached.at >= CACHE_MS)
      cached = { at: now(), value: read() }
    return cached.value
  }
}
