import type { ConversationItem, ToolBlock } from "@/lib/smith"

export type TerminalCall = {
  action: string
  id?: string
  name?: string
  agentId?: string
  pattern?: string
  timeoutMs: number
  waitStartedAt?: number
  result?: string
}

const MAX_WAIT_MS = 300_000
const DEFAULT_WAIT_MS = 60_000

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function record(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object")
    return value as Record<string, unknown>
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown
      if (parsed && typeof parsed === "object")
        return parsed as Record<string, unknown>
    } catch {
      return {}
    }
  }
  return {}
}

export function terminalCall(
  block: Pick<ToolBlock, "args" | "details">
): TerminalCall {
  const args = record(block.args)
  const details = record(block.details)
  const timeout =
    typeof details.timeoutMs === "number"
      ? details.timeoutMs
      : typeof args.timeout_ms === "number"
        ? args.timeout_ms
        : DEFAULT_WAIT_MS
  const id = text(args.id) ?? text(details.id)
  const name = text(details.name)
  const agentId = text(details.agentId)
  const pattern = text(args.pattern) ?? text(details.pattern)
  const result = text(details.result)
  return {
    action: text(args.action) ?? "",
    ...(id ? { id } : {}),
    ...(name ? { name } : {}),
    ...(agentId ? { agentId } : {}),
    ...(pattern ? { pattern } : {}),
    timeoutMs: Math.min(MAX_WAIT_MS, Math.max(0, timeout)),
    ...(typeof details.waitStartedAt === "number"
      ? { waitStartedAt: details.waitStartedAt }
      : {}),
    ...(result ? { result } : {}),
  }
}

export function terminalJobLabel(
  call: Pick<TerminalCall, "id" | "name">,
  lookup?: (id: string) => string | undefined
) {
  if (call.name) return call.name
  if (!call.id) return undefined
  const known = lookup?.(call.id)?.trim()
  if (known) return known
  return call.id
}

export function terminalWaitOutcome(
  result: string | undefined,
  output = ""
): string | undefined {
  switch (result) {
    case "match":
      return "matched"
    case "waiting":
      return "input wanted"
    case "exit":
    case "ended":
      return "exited"
    case "timeout":
      return "timed out"
    case "aborted":
      return "stopped"
  }
  if (/^(Matched new output|Found in earlier output)/.test(output))
    return "matched"
  if (output.startsWith("The job waits for input")) return "input wanted"
  if (output.startsWith("Timed out")) return "timed out"
  if (/^The job (exited|does not run)/.test(output)) return "exited"
  if (output.startsWith("The wait was stopped")) return "stopped"
  return undefined
}

export function formatTimeLeft(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return minutes > 0 ? `${minutes}m ${rest}s left` : `${rest}s left`
}

export function terminalWaitDeadline(
  call: Pick<TerminalCall, "timeoutMs" | "waitStartedAt">,
  startedAt: number | undefined
) {
  const start = call.waitStartedAt ?? startedAt
  return start === undefined ? undefined : start + call.timeoutMs
}

export function terminalLabel(
  block: Pick<ToolBlock, "args" | "details" | "running">
) {
  if (terminalCall(block).action !== "wait") return undefined
  return block.running ? "Waiting for" : "Waited for"
}

export function terminalSummary(
  block: Pick<ToolBlock, "args" | "details" | "running" | "output">,
  lookup?: (id: string) => string | undefined
) {
  const call = terminalCall(block)
  const label = terminalJobLabel(call, lookup)
  if (call.action === "wait") {
    const outcome = block.running
      ? undefined
      : terminalWaitOutcome(call.result, block.output)
    const job = `${label ?? "a job"}${call.pattern ? ` until ${call.pattern}` : ""}`
    return outcome ? `${job} · ${outcome}` : job
  }
  const args = record(block.args)
  return [call.action, label ?? text(args.label) ?? text(args.command)]
    .filter(Boolean)
    .join(" · ")
}

export type RunningTerminalWait = {
  callId: string
  jobId: string
  name?: string
  agentId?: string
  pattern?: string
}

export function runningTerminalWaits(
  items: ReadonlyArray<ConversationItem>
): Array<RunningTerminalWait> {
  const waits: Array<RunningTerminalWait> = []
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]
    if (item.kind === "user") {
      if (item.queued) continue
      break
    }
    for (const block of item.blocks) {
      if (block.type !== "tool" || block.name !== "terminal") continue
      if (!block.running) continue
      const call = terminalCall(block)
      if (call.action !== "wait" || !call.id) continue
      waits.push({
        callId: block.callId ?? `${index}:${call.id}`,
        jobId: call.id,
        ...(call.name ? { name: call.name } : {}),
        ...(call.agentId ? { agentId: call.agentId } : {}),
        ...(call.pattern ? { pattern: call.pattern } : {}),
      })
    }
  }
  return waits
}
