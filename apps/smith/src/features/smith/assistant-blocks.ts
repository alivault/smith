import type { ConversationItem } from "@/lib/smith"

export type AssistantConversationBlock = Extract<
  ConversationItem,
  { kind: "assistant" }
>["blocks"][number]

/** One row of an assistant message: each visible block has its own row. */
export type AssistantBlockDescriptor = {
  key: string
  blockType: AssistantConversationBlock["type"]
  /** A tool call that the user must see or act on, as a question. */
  standsOut?: boolean
  /** Text that is more than a short note between two steps. */
  isLong?: boolean
}

/** The most text of a note that shows only in the line of the steps. */
const NOTE_MAX_CHARS = 240

function isLongText(text: string) {
  const trimmed = text.trim()
  return trimmed.length > NOTE_MAX_CHARS || trimmed.includes("\n")
}

function toolArgsKey(args: unknown) {
  if (typeof args === "string") return args
  if (args == null) return ""

  try {
    return JSON.stringify(args)
  } catch {
    return ""
  }
}

export function assistantBlockKey(block: AssistantConversationBlock) {
  switch (block.type) {
    case "text":
      return `text:${block.text}`
    case "thinking":
      return `thinking:${block.text}`
    case "tool":
      return `tool:${block.callId || block.name || "tool"}:${toolArgsKey(block.args)}`
    case "compaction":
      return `compaction:${block.tokensBefore}:${block.estimatedTokensAfter ?? ""}:${block.summary}`
    default:
      return "block"
  }
}

/**
 * React keys for the visible blocks of a message group. Keys do not include
 * the block position, so a block keeps its key when blocks before it appear
 * or disappear. The position only separates duplicate keys.
 */
export function assistantBlockRenderKeys(
  blocks: Array<AssistantConversationBlock>
) {
  const seen = new Set<string>()
  return blocks.map((block, index) => {
    const baseKey =
      block.renderKey || block.blockKey || assistantBlockKey(block)
    const key = seen.has(baseKey) ? `${baseKey}:${index}` : baseKey
    seen.add(key)
    return key
  })
}

/**
 * True when a block shows. A tool call shows as soon as it starts to
 * stream, also before its name or arguments are complete.
 */
export function assistantBlockIsVisible({
  block,
  hideToolBlocks,
}: {
  block: AssistantConversationBlock
  hideThinking: boolean
  hideToolBlocks: boolean
}) {
  switch (block.type) {
    case "text":
      return Boolean(block.text.trim())
    case "compaction":
      return true
    case "thinking":
      // Hidden thinking shows as a collapsed row.
      return Boolean(block.text.trim())
    case "tool":
      return !hideToolBlocks
    default:
      return false
  }
}

export function assistantBlockDescriptors(
  blocks: Array<AssistantConversationBlock>,
  keys: Array<string>,
  standsOut: (
    block: AssistantConversationBlock & { type: "tool" }
  ) => boolean = () => false
): Array<AssistantBlockDescriptor> {
  return blocks.map((block, index) => ({
    key: keys[index]!,
    blockType: block.type,
    ...((block.type === "tool" && standsOut(block)) ||
    (block.type === "text" && block.isError)
      ? { standsOut: true }
      : {}),
    ...(block.type === "text" && isLongText(block.text)
      ? { isLong: true }
      : {}),
  }))
}

export type AssistantBlockRun = {
  steps: boolean
  blocks: Array<AssistantBlockDescriptor>
}

/**
 * The rows of an assistant message. Each run of steps (tool calls, hidden
 * thinking, and what the agent says between them) is one row, and each other
 * block has its own. Text after the last step of a run is not a part of it: it
 * can be the answer, or what a question is about. Only while the agent works,
 * a short text at the end stays in the run, because more steps can follow.
 */
export function assistantBlockRuns(
  blocks: Array<AssistantBlockDescriptor>,
  { hideThinking, working }: { hideThinking: boolean; working: boolean }
): Array<AssistantBlockRun> {
  const runs: Array<AssistantBlockRun> = []
  for (const block of blocks) {
    const steps =
      block.blockType === "tool" || block.blockType === "text"
        ? !block.standsOut
        : block.blockType === "thinking" && hideThinking
    const last = runs.at(-1)
    if (steps && last?.steps) last.blocks.push(block)
    else runs.push({ steps, blocks: [block] })
  }
  return runs.flatMap((run, index) => {
    if (!run.steps) return [run]
    const end = run.blocks.findLastIndex((block) => block.blockType !== "text")
    const text = run.blocks.slice(end + 1)
    const canContinue = working && index === runs.length - 1
    if (end >= 0 && canContinue && !text.some((block) => block.isLong))
      return [run]
    return [
      ...(end >= 0
        ? [{ steps: true, blocks: run.blocks.slice(0, end + 1) }]
        : []),
      ...text.map((block) => ({ steps: false, blocks: [block] })),
    ]
  })
}

function sameAssistantBlockDescriptor(
  left: AssistantBlockDescriptor,
  right: AssistantBlockDescriptor
) {
  return (
    left.key === right.key &&
    left.blockType === right.blockType &&
    left.standsOut === right.standsOut &&
    left.isLong === right.isLong
  )
}

/**
 * The next descriptors, with the previous objects where they did not change,
 * and the previous array when nothing changed. So rows do not render again
 * while the message streams.
 */
export function reconcileAssistantBlockDescriptors(
  previousGroups: Array<AssistantBlockDescriptor>,
  nextGroups: Array<AssistantBlockDescriptor>
) {
  if (previousGroups.length === 0) return nextGroups

  let changed = previousGroups.length !== nextGroups.length
  const groups: Array<AssistantBlockDescriptor> = []

  for (let index = 0; index < nextGroups.length; index += 1) {
    const previousGroup = previousGroups[index]
    const nextGroup = nextGroups[index]

    if (
      previousGroup &&
      nextGroup &&
      sameAssistantBlockDescriptor(previousGroup, nextGroup)
    ) {
      groups.push(previousGroup)
      continue
    }

    changed = true
    groups.push(nextGroup)
  }

  return changed ? groups : previousGroups
}
