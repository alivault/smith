import { readdir, readFile } from "node:fs/promises"

import type { HostBridge } from "../extensions/host.ts"

export const STALL_MS = 10 * 60_000
export const CHECK_MS = 60_000
const IDLE_CPU_MS = 500
const IDLE_IO_BYTES = 256 * 1024
const USER_HZ = 100

export type ProcessSample = {
  at: number
  processes: Map<number, { cpuMs: number; io: number; command: string }>
}

export type BashCall = {
  agentId: string
  callId: string
  command: string
  marker: string
  startedAt: number
  lastOutputAt: number
  sample?: ProcessSample
  reported?: boolean
}

const calls = new Map<string, BashCall>()

function key(agentId: string, callId: string) {
  return `${agentId}\u0000${callId}`
}

export function startBashCall(input: {
  agentId: string
  callId: string
  command: string
  now?: number
}): BashCall {
  const now = input.now ?? Date.now()
  const call: BashCall = {
    agentId: input.agentId,
    callId: input.callId,
    command: input.command,
    marker: `${input.agentId}/${input.callId}/${now}`,
    startedAt: now,
    lastOutputAt: now,
  }
  calls.set(key(input.agentId, input.callId), call)
  return call
}

export function endBashCall(call: BashCall) {
  const id = key(call.agentId, call.callId)
  if (calls.get(id) === call) calls.delete(id)
}

export function bashCall(agentId: string, callId: string) {
  return calls.get(key(agentId, callId))
}

export function bashCalls(): BashCall[] {
  return [...calls.values()]
}

export function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} h ${rest} min` : `${hours} h`
}

export function commandLine(command: string, max = 200) {
  const lines = command.trim().split("\n")
  const first = lines[0] ?? ""
  const text = lines.length > 1 ? `${first} …` : first
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

async function readProcess(pid: number) {
  try {
    const stat = await readFile(`/proc/${pid}/stat`, "utf8")
    const close = stat.lastIndexOf(")")
    const command = stat.slice(stat.indexOf("(") + 1, close)
    const fields = stat
      .slice(close + 2)
      .split(" ")
      .map((value) => Number(value))
    const ticks =
      (fields[11] ?? 0) +
      (fields[12] ?? 0) +
      (fields[13] ?? 0) +
      (fields[14] ?? 0)
    let io = 0
    try {
      const text = await readFile(`/proc/${pid}/io`, "utf8")
      for (const match of text.matchAll(/^(?:rchar|wchar): (\d+)$/gm))
        io += Number(match[1])
    } catch {}
    return { cpuMs: (ticks * 1000) / USER_HZ, io, command }
  } catch {
    return undefined
  }
}

export async function sampleProcesses(
  markers: string[]
): Promise<Map<string, ProcessSample> | undefined> {
  if (process.platform !== "linux") return undefined
  const result = new Map<string, ProcessSample>()
  const wanted = new Map(
    markers.map((marker) => [`SMITH_TOOL_CALL=${marker}`, marker])
  )
  for (const marker of markers)
    result.set(marker, { at: Date.now(), processes: new Map() })
  let names: string[]
  try {
    names = await readdir("/proc")
  } catch {
    return undefined
  }
  await Promise.all(
    names
      .filter((name) => /^\d+$/.test(name))
      .map(async (name) => {
        const pid = Number(name)
        if (pid === process.pid) return
        let environ: string
        try {
          environ = await readFile(`/proc/${pid}/environ`, "utf8")
        } catch {
          return
        }
        for (const entry of environ.split("\0")) {
          const marker = wanted.get(entry)
          if (marker === undefined) continue
          const info = await readProcess(pid)
          if (info) result.get(marker)!.processes.set(pid, info)
          return
        }
      })
  )
  return result
}

export function almostIdle(before: ProcessSample, after: ProcessSample) {
  let cpu = 0
  let io = 0
  for (const [pid, now] of after.processes) {
    const then = before.processes.get(pid)
    if (!then || then.command !== now.command) return false
    cpu += Math.max(0, now.cpuMs - then.cpuMs)
    io += Math.max(0, now.io - then.io)
  }
  return cpu < IDLE_CPU_MS && io < IDLE_IO_BYTES
}

export function stallMessage(input: {
  agentId: string
  title?: string
  command: string
  ranMs: number
  silentMs: number
  pids: Array<{ pid: number; command: string }> | undefined
}) {
  const pids =
    input.pids === undefined
      ? "unknown (Smith reads processes only on Linux)"
      : input.pids.length === 0
        ? "none found"
        : input.pids.map((item) => `${item.pid} (${item.command})`).join(", ")
  return [
    `Agent ${input.agentId}${input.title ? ` (${input.title})` : ""} may hang: one bash call has run for ${formatDuration(input.ranMs)}, with no new output for ${formatDuration(input.silentMs)}${input.pids === undefined ? "" : " and almost no CPU or I/O"}.`,
    `Command: ${commandLine(input.command, 500)}`,
    `PIDs: ${pids}`,
    `It may wait for input (an editor or a prompt). To stop the call, stop the agent (agents, action stop) or kill the PIDs, then tell the agent what to do.`,
  ].join("\n")
}

export async function checkBashCalls(
  host: HostBridge,
  options: {
    now?: number
    stallMs?: number
    sample?: typeof sampleProcesses
  } = {}
) {
  const services = host.current
  if (!services) return []
  const now = options.now ?? Date.now()
  const stallMs = options.stallMs ?? STALL_MS
  const sample = options.sample ?? sampleProcesses
  const candidates = bashCalls().filter((call) => {
    if (call.reported || !services.agents.has(call.agentId)) return false
    if (!services.agents.meta(call.agentId).parent) return false
    return now - call.lastOutputAt >= stallMs - CHECK_MS
  })
  if (candidates.length === 0) return []
  const samples = await sample(candidates.map((call) => call.marker))
  const reported: BashCall[] = []
  for (const call of candidates) {
    const current = samples?.get(call.marker)
    const before = call.sample
    if (current) call.sample = current
    const silentMs = now - call.lastOutputAt
    if (silentMs < stallMs) continue
    if (current && (!before || !almostIdle(before, current))) continue
    const parent = services.agents.meta(call.agentId).parent
    if (!parent || !services.agents.has(parent)) continue
    call.reported = true
    reported.push(call)
    const title = services.agents
      .list({ parent })
      .find((item) => item.id === call.agentId)?.title
    await services.agents
      .followUp(
        parent,
        stallMessage({
          agentId: call.agentId,
          ...(title ? { title } : {}),
          command: call.command,
          ranMs: now - call.startedAt,
          silentMs,
          pids: current
            ? [...current.processes].map(([pid, info]) => ({
                pid,
                command: info.command,
              }))
            : undefined,
        }),
        `stall:${call.agentId}:${call.callId}`
      )
      .catch((error: unknown) => {
        console.warn("[smith] could not report a stalled bash call:", error)
      })
  }
  return reported
}

let watchdog: NodeJS.Timeout | undefined

export function ensureWatchdog(host: HostBridge) {
  if (watchdog) return
  let checking = false
  watchdog = setInterval(() => {
    if (calls.size === 0) {
      clearInterval(watchdog)
      watchdog = undefined
      return
    }
    if (checking) return
    checking = true
    void checkBashCalls(host).finally(() => {
      checking = false
    })
  }, CHECK_MS)
  watchdog.unref()
}
