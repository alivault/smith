import type { ConversationItem } from "./items.ts"

type HistoryHit = {
  id: string
  index: number
  role: "user" | "assistant" | "tool"
  snippet: string
}

/** Like the cross-agent index, omit thinking. Search the full tool output. */
function matchItem(item: ConversationItem, pattern: RegExp) {
  function match(role: HistoryHit["role"], text: string) {
    const at = text.search(pattern)
    if (at !== -1) return { role, text, at }
  }
  if (item.kind === "user") return match("user", item.text)
  for (const block of item.blocks) {
    if (block.type === "thinking") continue
    const hit =
      block.type === "tool"
        ? (match("tool", block.output) ?? match("tool", block.name ?? ""))
        : match(
            "assistant",
            block.type === "compaction" ? block.summary : block.text
          )
    if (hit) return hit
  }
}

/** One hit per committed item, with the same key and index as /agent/history. */
export function searchHistory(
  history: readonly ConversationItem[],
  query: string,
  offset: number,
  limit: number
) {
  const items: HistoryHit[] = []
  let total = 0
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu")
  for (let index = history.length - 1; index >= 0; index--) {
    const item = history[index]!
    const hit = matchItem(item, pattern)
    if (!hit) continue
    total++
    if (total <= offset || items.length >= limit) continue
    const { role, text, at } = hit
    const start = Math.max(0, at - 80)
    const end = at + query.length + 80
    const snippet =
      (start ? "…" : "") +
      text.slice(start, end) +
      (end < text.length ? "…" : "")
    items.push({ id: item.itemKey, index, role, snippet })
  }
  return { items, total }
}
