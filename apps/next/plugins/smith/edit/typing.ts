// What Tab and Enter do in a file, as the replacement of a range by a text.

export type Change = {
  from: number
  to: number
  text: string
  /** The selection after it. */
  select: [from: number, to: number]
}

/** How the file indents: a tab, or its smallest step of spaces. */
export function indentOf(text: string) {
  let least = 0
  let lines = 0
  for (const [, space] of text.matchAll(/^([ \t]+)\S/gm)) {
    if (space!.includes("\t")) return "\t"
    if (space!.length > 1 && (!least || space!.length < least))
      least = space!.length
    if (++lines > 500) break
  }
  return " ".repeat(Math.min(least || 2, 8))
}

/** A new line starts under the text of the one before it. */
export function enter(text: string, from: number, to: number): Change {
  const start = text.lastIndexOf("\n", from - 1) + 1
  const space = /^[ \t]*/.exec(text.slice(start, from))![0]
  const at = from + 1 + space.length
  return { from, to, text: `\n${space}`, select: [at, at] }
}

export function tab(
  text: string,
  from: number,
  to: number,
  back: boolean,
  unit = indentOf(text)
): Change | undefined {
  if (!back && !text.slice(from, to).includes("\n"))
    return {
      from,
      to,
      text: unit,
      select: [from + unit.length, from + unit.length],
    }
  // Every line the selection touches, but not one it only ends before.
  const start = text.lastIndexOf("\n", from - 1) + 1
  const last = to > from && text[to - 1] === "\n" ? to - 1 : to
  const found = text.indexOf("\n", last)
  const end = found < 0 ? text.length : found
  const lines = text.slice(start, end).split("\n")
  const next = lines.map((line) => {
    if (!back) return line && unit + line
    if (line.startsWith("\t")) return line.slice(1)
    const spaces = /^ */.exec(line)![0].length
    return line.slice(Math.min(spaces, unit === "\t" ? 2 : unit.length))
  })
  const joined = next.join("\n")
  if (joined === text.slice(start, end)) return
  const first = next[0]!.length - lines[0]!.length
  const all = joined.length - (end - start)
  const at = Math.max(start, from + first)
  return {
    from: start,
    to: end,
    text: joined,
    select: from === to ? [at, at] : [at, Math.max(at, to + all)],
  }
}
