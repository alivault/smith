/**
 * Join the wrapped lines of Markdown paragraphs and list items, so that
 * each paragraph or item is one line. Markdown reads such a line break as a
 * space, but apps that take plain text (Slack, chat boxes, text fields) keep
 * it as a hard break, and Slack even joins a wrapped list item with no
 * space ("test.Production").
 *
 * Code blocks, tables, headings, quotes, HTML, and hard breaks (two spaces
 * or a backslash at the end of a line) stay as they are.
 */
export function unwrapMarkdown(markdown: string) {
  const lines = markdown.split(/\r?\n/)
  const out: string[] = []
  let fence: string | null = null
  // The open paragraph or list item that the next line can continue.
  let open = false
  // The indent of the text of the open list item (0 outside a list).
  let itemIndent = 0

  for (const line of lines) {
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fence) {
      out.push(line)
      if (fenceMatch && fenceMatch[1].startsWith(fence)) fence = null
      continue
    }
    if (fenceMatch) {
      fence = fenceMatch[1].slice(0, 3)
      out.push(line)
      open = false
      continue
    }
    if (!line.trim()) {
      out.push(line)
      open = false
      continue
    }

    const indent = line.length - line.trimStart().length
    // An indented line continues an open paragraph (indented code cannot
    // interrupt one), so only the markers below start a new block.
    const text = line.trim()
    const listItem = /^ *([-*+]|\d{1,9}[.)])( +)(?=\S)/.exec(line)
    const startsBlock =
      listItem !== null ||
      /^#{1,6}(\s|$)/.test(text) ||
      text.startsWith(">") ||
      text.startsWith("|") ||
      text.startsWith("<") ||
      /^([-*_])( *\1){2,} *$/.test(text) ||
      /^=+ *$|^-+ *$/.test(text)

    const previous = out.at(-1) ?? ""
    const hardBreak = / {2,}$|\\$/.test(previous)
    if (open && !startsBlock && !hardBreak) {
      out[out.length - 1] = `${previous.trimEnd()} ${text}`
      continue
    }

    out.push(line)
    if (listItem) {
      itemIndent = listItem[0].length
      open = true
    } else if (
      /^#{1,6}(\s|$)/.test(text) ||
      text.startsWith("|") ||
      text.startsWith("<") ||
      /^([-*_])( *\1){2,} *$/.test(text)
    ) {
      open = false
    } else {
      // A paragraph, or a quote line that the next quote line continues.
      if (indent < itemIndent) itemIndent = 0
      open = !text.startsWith(">")
    }
  }
  return out.join("\n")
}
