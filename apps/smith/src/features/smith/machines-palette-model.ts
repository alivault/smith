import type { ForwardsList } from "@/features/smith/forwarded-ports"
import type { MachineInfo } from "@/features/smith/machine-store"
import { problemText } from "@/features/smith/machine-setup"
import {
  canUpdateMachine,
  type UpdatableMachineInfo,
} from "@/features/smith/machine-update"
import { LOCAL_MACHINE_ID } from "@/lib/smith/machine"

export type SystemResources = {
  arch: string
  system: string
  cpu?: number
  memory: { total: number; available: number }
  disk?: { total: number; free: number }
  uptime: number
}

export const SYSTEM_RESOURCES_FEATURE = "system-resources"

export function hubFirst<T extends { id: string }>(machines: ReadonlyArray<T>) {
  return [
    ...machines.filter((machine) => machine.id === LOCAL_MACHINE_ID),
    ...machines.filter((machine) => machine.id !== LOCAL_MACHINE_ID),
  ]
}

export function updateFailed(
  machine: UpdatableMachineInfo,
  hub: string | undefined
) {
  return machine.update?.state === "failed" && canUpdateMachine(machine, hub)
}

export function machineNeedsAttention(
  machine: UpdatableMachineInfo & Pick<MachineInfo, "state" | "problem">,
  hub: string | undefined
) {
  if (!machine.enabled || machine.update?.state === "updating") return false
  return (
    updateFailed(machine, hub) ||
    machine.state === "offline" ||
    machine.state === "attention" ||
    (machine.state === "connecting" && machine.problem !== undefined)
  )
}

const PLAIN_REASONS: ReadonlyArray<[RegExp, (host: string) => string]> = [
  [
    /could not resolve hostname|name or service not known|nodename nor servname/i,
    (host) => `The network does not know the name ${host}.`,
  ],
  [
    /connection refused/i,
    () => "The computer is there, but it does not accept SSH.",
  ],
  [
    /timed out|no route to host|host is down|network is unreachable|did not answer|does not answer/i,
    () => "The computer does not answer. It can be asleep or off the network.",
  ],
  [
    /connection .*(closed|reset)|broken pipe|event stream failed/i,
    () => "The connection broke.",
  ],
]

function hostOf(target: string) {
  return target.replace(/^ssh:\/\//, "").replace(/^[^@]*@|:\d+\/?$/g, "")
}

export function machineReason(
  machine: Pick<MachineInfo, "problem" | "target">
): { text: string; raw?: string } | undefined {
  const problem = machine.problem
  if (!problem) return undefined
  const plain =
    problem.kind === "error"
      ? PLAIN_REASONS.find(([pattern]) => pattern.test(problem.message))?.[1](
          hostOf(machine.target)
        )
      : undefined
  const text = plain ?? problemText(problem.message)
  const raw = [
    ...new Set([
      ...(plain ? [problem.message] : []),
      ...(problem.detail ? [problem.detail.trim()] : []),
    ]),
  ].filter((part) => part && part !== text)
  const lines = raw.filter(
    (part) => !raw.some((other) => other !== part && other.includes(part))
  )
  return { text, ...(lines.length ? { raw: lines.join("\n") } : {}) }
}

export function machineProblemText(
  machine: Pick<
    MachineInfo,
    | "id"
    | "enabled"
    | "state"
    | "problem"
    | "target"
    | "update"
    | "version"
    | "summary"
  >,
  hub: string | undefined,
  resources: SystemResources | undefined
) {
  if (!machine.enabled) return undefined
  if (machine.state !== "online") {
    const kind = machine.problem?.kind
    return kind === "error" || kind === "setup"
      ? firstSentence(machineReason(machine)?.text)
      : undefined
  }
  if (updateFailed(machine, hub))
    return `Update failed: ${machine.update?.message ?? "unknown error"}`
  const low = resources
    ? resourceValues(resources).find(({ low }) => low)
    : undefined
  return low?.low
}

function firstSentence(text: string | undefined) {
  return text?.split(/(?<=\.) /)[0]
}

export function durationText(ms: number) {
  const minutes = Math.floor(Math.max(0, ms) / 60_000)
  if (minutes < 1) return "less than 1 min"
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `${hours} h`
  return `${Math.floor(hours / 24)} d`
}

const GB = 1024 ** 3

function gigabytes(bytes: number) {
  const value = bytes / GB
  return value >= 10 ? String(Math.round(value)) : value.toFixed(1)
}

function sizeText(bytes: number) {
  if (bytes >= 1000 * GB) return `${(bytes / GB / 1024).toFixed(1)} TB`
  if (bytes >= GB) return `${gigabytes(bytes)} GB`
  return `${Math.round(bytes / 1024 ** 2)} MB`
}

const LOW_DISK = 0.1
const LOW_MEMORY = 0.05

export type ResourceValue = {
  text: string
  low?: string
}

export function resourceValues({
  cpu,
  memory,
  disk,
}: SystemResources): Array<ResourceValue> {
  return [
    ...(cpu === undefined ? [] : [{ text: `CPU ${Math.round(cpu * 100)}%` }]),
    {
      text: `Memory ${gigabytes(memory.total - memory.available)} of ${gigabytes(memory.total)} GB`,
      ...(memory.available / memory.total < LOW_MEMORY
        ? { low: "Low memory" }
        : {}),
    },
    ...(disk
      ? [
          {
            text: `Disk ${sizeText(disk.free)} free`,
            ...(disk.free / disk.total < LOW_DISK
              ? { low: "Low disk space" }
              : {}),
          },
        ]
      : []),
  ]
}

export function forwardsOfMachine(
  list: ForwardsList,
  machineId: string,
  machineIds: ReadonlyArray<string>
): ForwardsList {
  const here = (target: string) =>
    target === machineId ||
    (machineId === LOCAL_MACHINE_ID && !machineIds.includes(target))
  return {
    reverse: list.reverse.filter((row) => here(row.targetId)),
    helper: list.helper.filter((row) => here(row.machineId)),
  }
}
