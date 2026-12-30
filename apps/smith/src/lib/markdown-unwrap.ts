export function unwrapMarkdown(markdown: string) {
  const lines = markdown.split(/\r?\n/)
  const out: string[] = []
  let fence: string | null = null
  let open = false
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
      if (indent < itemIndent) itemIndent = 0
      open = !text.startsWith(">")
    }
  }
  return out.join("\n")
}
