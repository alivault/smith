import type { ConversationItem } from "@/lib/smith"

export type AssistantConversationBlock = Extract<
  ConversationItem,
  { kind: "assistant" }
>["blocks"][number]

export type AssistantBlockDescriptor = {
  key: string
  blockType: AssistantConversationBlock["type"]
  standsOut?: boolean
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

export function isToolForUser(block: AssistantConversationBlock) {
  if (block.type !== "tool") return false
  if (block.name === "ask_user") return true
  return (
    block.name === "job_start" &&
    Boolean(block.running) &&
    (block.args as { interactive?: unknown } | null | undefined)
      ?.interactive === true
  )
}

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
      return Boolean(block.text.trim())
    case "tool":
      return !hideToolBlocks || isToolForUser(block)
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
    ...(block.type === "tool" && standsOut(block) ? { standsOut: true } : {}),
  }))
}

export function assistantBlockRuns(
  blocks: Array<AssistantBlockDescriptor>,
  hideThinking: boolean
) {
  const runs: Array<{
    steps: boolean
    blocks: Array<AssistantBlockDescriptor>
  }> = []
  for (const block of blocks) {
    const steps =
      block.blockType === "tool"
        ? !block.standsOut
        : block.blockType === "thinking" && hideThinking
    const last = runs.at(-1)
    if (steps && last?.steps) last.blocks.push(block)
    else runs.push({ steps, blocks: [block] })
  }
  return runs
}

function sameAssistantBlockDescriptor(
  left: AssistantBlockDescriptor,
  right: AssistantBlockDescriptor
) {
  return (
    left.key === right.key &&
    left.blockType === right.blockType &&
    left.standsOut === right.standsOut
  )
}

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
