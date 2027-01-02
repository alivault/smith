import { plainWords } from "./plain-words.ts"

export type NoticeText = { title: string; body: string }

export const NOTICE_MAX_CHARS = 120

export function noticePreview(markdown: string) {
  const words = plainWords(markdown)
  if (words.length <= NOTICE_MAX_CHARS) return words
  const start = words.slice(0, NOTICE_MAX_CHARS)
  const lastSpace = start.lastIndexOf(" ")
  return `${start.slice(0, lastSpace > 0 ? lastSpace : undefined)}…`
}

function noticeTitle(agentTitle: string | undefined) {
  return agentTitle?.trim() || "New agent"
}

export function doneNotice({
  title,
  text = "",
  outcome,
  reason,
}: {
  title?: string
  text?: string
  outcome?: string
  reason?: string
}): NoticeText {
  const body =
    reason === "manual_compaction"
      ? "Context compacted"
      : outcome === "error"
        ? "Stopped with an error"
        : noticePreview(text) || "Done"
  return { title: noticeTitle(title), body }
}

export function questionNotice({
  title,
  question = "",
}: {
  title?: string
  question?: string
}): NoticeText {
  return {
    title: noticeTitle(title),
    body: noticePreview(question) || "Needs you",
  }
}
