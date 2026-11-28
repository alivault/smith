/**
 * Keep the conversation items of one agent up to date from its event
 * stream. The server keeps a copy of what each stream's client holds
 * (`apps/smith/server/src/core/client-items.ts`), so a `state_sync` can be a
 * patch. Apply the delta operations exactly as that copy does, or the next
 * patch does not fit.
 */
import type {
  AssistantBlock,
  AssistantItem,
  ConversationItem,
  DeltaOperation,
  ItemsPatch,
} from "./types"

function updateToolBlock(
  blocks: readonly AssistantBlock[],
  operation: Extract<DeltaOperation, { op: "updateTool" }>
) {
  const index = blocks.findIndex(
    (block) => block.type === "tool" && block.callId === operation.callId
  )
  const block = blocks[index]
  if (index < 0 || block?.type !== "tool") return undefined
  const next = [...blocks]
  next[index] = {
    ...block,
    ...(typeof operation.output === "string"
      ? { output: operation.output }
      : {}),
    ...(Object.prototype.hasOwnProperty.call(operation, "details")
      ? { details: operation.details }
      : {}),
    ...(typeof operation.isError === "boolean"
      ? { isError: operation.isError }
      : {}),
    running: operation.running,
  }
  return next
}

function placeBlock(
  blocks: readonly AssistantBlock[],
  block: AssistantBlock,
  contentIndex: number
) {
  const index = blocks.findIndex((entry) => entry.blockKey === block.blockKey)
  const next = [...blocks]
  if (index >= 0) next[index] = block
  else next.splice(Math.max(0, Math.min(contentIndex, next.length)), 0, block)
  return next
}

/** The items after the delta operations; undefined for an unknown operation. */
export function applyDelta(
  items: readonly ConversationItem[],
  operations: readonly DeltaOperation[]
): ConversationItem[] | undefined {
  let streamingIndex = -1
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]
    if (item?.kind === "assistant" && item.streaming) {
      streamingIndex = index
      break
    }
  }
  const current = items[streamingIndex]
  let assistant: AssistantItem =
    current?.kind === "assistant"
      ? current
      : {
          kind: "assistant",
          itemKey: "streaming",
          renderKey: "streaming",
          blocks: [],
          streaming: true,
          done: false,
        }
  let streamingTouched = false
  const next = [...items]

  for (const operation of operations) {
    if (operation.op === "updateTool") {
      if (streamingIndex >= 0 || streamingTouched) {
        const blocks = updateToolBlock(assistant.blocks, operation)
        if (blocks) {
          assistant = { ...assistant, blocks }
          streamingTouched = true
          continue
        }
      }
      for (let index = next.length - 1; index >= 0; index -= 1) {
        const item = next[index]
        if (index === streamingIndex || item?.kind !== "assistant") continue
        const blocks = updateToolBlock(item.blocks, operation)
        if (!blocks) continue
        next[index] = { ...item, blocks }
        break
      }
      continue
    }
    if (operation.op === "replaceItem") {
      streamingTouched = true
      assistant = operation.item
      continue
    }
    if (operation.op === "appendBlock") {
      streamingTouched = true
      const before = assistant.blocks.find(
        (block) => block.blockKey === operation.blockKey
      )
      const text =
        (before?.type === operation.blockType && "text" in before
          ? before.text
          : "") + operation.delta
      const block: AssistantBlock =
        operation.blockType === "text"
          ? { type: "text", blockKey: operation.blockKey, text }
          : { type: "thinking", blockKey: operation.blockKey, text }
      assistant = {
        ...assistant,
        blocks: placeBlock(assistant.blocks, block, operation.contentIndex),
      }
      continue
    }
    if (operation.op === "replaceBlock") {
      streamingTouched = true
      assistant = {
        ...assistant,
        blocks: placeBlock(
          assistant.blocks,
          operation.block,
          operation.contentIndex
        ),
      }
      continue
    }
    return undefined
  }

  if (streamingTouched) {
    const item: AssistantItem = { ...assistant, streaming: true, done: false }
    if (streamingIndex >= 0) next[streamingIndex] = item
    else next.push(item)
  }
  return next
}

/** Splice a state sync patch into the items. */
export function applyPatch(
  items: readonly ConversationItem[],
  patch: ItemsPatch
): ConversationItem[] {
  const start = Math.max(0, Math.min(patch.start, items.length))
  const deleteCount = Math.max(
    0,
    Math.min(patch.deleteCount, items.length - start)
  )
  return [
    ...items.slice(0, start),
    ...patch.items,
    ...items.slice(start + deleteCount),
  ]
}
