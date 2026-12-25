// Input is a bounded unified hunk preview, not a document or rich text.
// Only number lines after a recognizable hunk header; keep metadata literal.
type Row = { kind: string; text: string; before?: number; after?: number }
export function diffRows(patch: string): Row[] {
  let before: number | undefined, after: number | undefined
  return patch.split("\n").map((text) => {
    const header = /^@@ -(\d{1,10})(?:,\d+)? \+(\d{1,10})(?:,\d+)? @@/.exec(
      text
    )
    if (header) {
      before = Number(header[1])
      after = Number(header[2])
    } else if (before !== undefined && after !== undefined) {
      if (text.startsWith("+")) return { kind: "add", text, after: after++ }
      if (text.startsWith("-"))
        return { kind: "remove", text, before: before++ }
      if (text.startsWith(" "))
        return { kind: "context", text, before: before++, after: after++ }
      if (!text.startsWith("\\")) before = after = undefined
    }
    return { kind: "meta", text }
  })
}
