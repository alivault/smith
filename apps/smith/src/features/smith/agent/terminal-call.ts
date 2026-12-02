import type { ConversationItem, ToolBlock } from "@/lib/smith"

/**
 * A call of the `terminal` tool, read from its arguments and details.
 *
 * The server puts the job's name in the details (`name`, and `agentId` for a
 * job of another agent). A wait sets them when it starts, with `pattern`,
 * `timeoutMs`, and `waitStartedAt`, and adds `result` when it ends. Older
 * calls have only `id` and `result` (wait) or no details: the client then
 * looks the name up in the jobs it knows, or shows the ID.
 */
export type TerminalCall = {
  action: string
  /** The job ID, or a user terminal ID (`u-…`). */
  id?: string
  /** The job's name from the details. */
  name?: string
  /** The agent that started the job, when it is another agent. */
  agentId?: string
  /** wait: the text or expression that ends the wait. */
  pattern?: string
  /** wait: how long it waits at most, in milliseconds. */
  timeoutMs: number
  /** wait: when the wait started, in epoch milliseconds. */
  waitStartedAt?: number
  /** wait: how it ended (`match`, `waiting`, `exit`, `ended`, `timeout`, `aborted`). */
  result?: string
}

/** The longest wait of the terminal tool, as the server clamps it. */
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

/**
 * The name to show for the job of a call: the name in the details, then the
 * name that `lookup` knows for the ID, then the ID. A user terminal without
 * a name is "your terminal".
 */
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

/** How a finished wait ended, in a few words. */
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
  // An old call without a result in its details: read its text.
  if (/^(Matched new output|Found in earlier output)/.test(output))
    return "matched"
  if (output.startsWith("The job waits for input")) return "input wanted"
  if (output.startsWith("Timed out")) return "timed out"
  if (/^The job (exited|does not run)/.test(output)) return "exited"
  if (output.startsWith("The wait was stopped")) return "stopped"
  return undefined
}

/** The time a wait has left, as "1m 28s left". */
export function formatTimeLeft(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return minutes > 0 ? `${minutes}m ${rest}s left` : `${rest}s left`
}

/** When the wait ends at the latest, or undefined without a start. */
export function terminalWaitDeadline(
  call: Pick<TerminalCall, "timeoutMs" | "waitStartedAt">,
  startedAt: number | undefined
) {
  const start = call.waitStartedAt ?? startedAt
  return start === undefined ? undefined : start + call.timeoutMs
}

/** The title of a terminal call's header, in place of the tool name. */
export function terminalLabel(
  block: Pick<ToolBlock, "args" | "details" | "running">
) {
  if (terminalCall(block).action !== "wait") return undefined
  return block.running ? "Waiting for" : "Waited for"
}

/**
 * The one-line summary of a terminal call, as plain text. A wait's summary
 * follows its title (`terminalLabel`): "engine builder until ready · matched".
 */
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

/** A running wait of the terminal tool: the agent waits on this job. */
export type RunningTerminalWait = {
  callId: string
  jobId: string
  name?: string
  agentId?: string
  pattern?: string
}

/**
 * The running waits of the terminal tool in a conversation. They are in the
 * newest turn: the scan stops at the user's last sent prompt.
 */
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
