import {
  type InputAuthor,
  inputChat,
  inputMentions,
} from "@earendil-works/pi-roam/v1/harness"

/** Words, and mentions by their place among the message's mentions. */
export type Parts = readonly (string | number)[]
/** A waiting message, as the agent's list has it. */
export type Item = {
  id: number
  mode: string
  content?: unknown
  entry?: { kind: string; data?: unknown }
  /** Until when it waits for its sender's edit (lib/queue-patch.mjs). */
  smithHeld?: number
}

export const isHeld = (item: Item) => (item.smithHeld ?? 0) > Date.now()

/** Whether the agent takes a message now: the first one is not being edited. */
export function hasNext(items: readonly Item[]) {
  const first =
    items.find(({ mode }) => mode === "steer") ??
    items.find(({ mode }) => mode === "followUp")
  return !!first && !isHeld(first)
}

type Data = {
  author: InputAuthor
  mentions?: { label: string; at: number; end: number; blocks: number }[]
}
/**
 * Writes `parts` as what the message says. A mention that is not among them
 * goes, with what the agent would read of it. False when they say nothing.
 */
export function reword(item: Item, parts: Parts) {
  const mentions = inputMentions(item.entry)
  const content = item.content as unknown[]
  // In front: who sent it, and what people said to each other before it.
  const said = inputChat(item.entry) ? 2 : 1
  let block =
    content.length - mentions.reduce((sum, { blocks }) => sum + blocks, 0)
  const blocks = mentions.map((mention) =>
    content.slice(block, (block += mention.blocks))
  )
  let text = ""
  const kept: number[] = []
  const placed: unknown[] = []
  for (const part of parts) {
    if (typeof part === "string") {
      text += part
      continue
    }
    const mention = mentions[part]
    if (!mention || kept.includes(part)) return false
    const at = text.length
    text += `@${mention.label}`
    kept.push(part)
    placed.push({ ...mention, at, end: text.length })
  }
  if (!text.trim() || text.length > 1_000_000) return false
  // Copies: what is in a document can't be put in it again.
  const copy = <T>(value: T) => JSON.parse(JSON.stringify(value)) as T
  item.content = copy([
    ...content.slice(0, said),
    { type: "text", text },
    ...kept.flatMap((index) => blocks[index]!),
  ])
  const data = copy(item.entry!.data) as Data
  delete data.mentions
  item.entry = {
    kind: item.entry!.kind,
    data: {
      ...data,
      ...(placed.length > 0 ? { mentions: copy(placed) } : {}),
    },
  }
  return true
}
