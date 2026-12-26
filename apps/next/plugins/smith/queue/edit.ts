import type { MachineId } from "@earendil-works/pi-roam/v1/environments"
import {
  type ExpandedMention,
  type InputAuthor,
  inputChat,
  inputMentions,
  type PlacedMention,
} from "@earendil-works/pi-roam/v1/harness"

/** A picture that was added: where it was put, and its name. */
export type Added = { machine: MachineId; path: string; label: string }
/** Words, mentions by their place among the message's mentions, and pictures. */
export type Parts = readonly (string | number | Added)[]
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

type Block = ExpandedMention["content"][number]
type Data = { author: InputAuthor; mentions?: unknown }
/** What a message says now, and what the agent reads of each mention in it. */
export type Said = {
  text: string
  /** None for one that was added: it is still to be read. */
  mentions: { mention: PlacedMention; content?: Block[]; outcome?: string }[]
}

// Copies: what is in a document can't be put in it again.
const copy = <T>(value: T) => JSON.parse(JSON.stringify(value)) as T
// In front: who sent it, and what people said to each other before it.
const before = (item: Item) => (inputChat(item.entry as never) ? 2 : 1)

/**
 * What `parts` say, of a waiting message. A mention that is not among them
 * goes, with what the agent would read of it. Undefined when they say nothing.
 */
export function said(item: Item, parts: Parts): Said | undefined {
  const mentions = inputMentions(item.entry as never)
  const content = item.content as Block[]
  let block =
    content.length - mentions.reduce((sum, { blocks }) => sum + blocks, 0)
  const contents = mentions.map((mention) =>
    content.slice(block, (block += mention.blocks))
  )
  let text = ""
  const kept = new Set<number>()
  const placed: Said["mentions"] = []
  for (const part of parts) {
    if (typeof part === "string") {
      text += part
      continue
    }
    const at = text.length
    if (typeof part === "object") {
      const { label, ...subject } = part
      text += `@${label}`
      const type = "pi.files.file" as PlacedMention["type"]
      placed.push({ mention: { type, subject, label, at, end: text.length } })
      continue
    }
    const mention = mentions[part]
    if (!mention || kept.has(part)) return
    kept.add(part)
    const { type, subject, label, outcome } = mention
    text += `@${label}`
    placed.push({
      mention: { type, subject, label, at, end: text.length },
      content: contents[part]!,
      outcome,
    })
  }
  if (!text.trim() || text.length > 1_000_000) return
  return copy({ text, mentions: placed })
}

/** Writes it into the waiting message. Everything in it has been read. */
export function reword(item: Item, { text, mentions }: Said) {
  const content = item.content as unknown[]
  item.content = copy([
    ...content.slice(0, before(item)),
    { type: "text", text },
    ...mentions.flatMap(({ content }) => content ?? []),
  ])
  const data = copy(item.entry!.data) as Data
  delete data.mentions
  if (mentions.length > 0)
    data.mentions = copy(
      mentions.map(({ mention, content, outcome }) => ({
        ...mention,
        blocks: content?.length ?? 0,
        outcome,
      }))
    )
  item.entry = { kind: item.entry!.kind, data }
}
