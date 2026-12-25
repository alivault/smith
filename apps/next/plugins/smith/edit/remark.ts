/** The most lines and characters of code that go with a comment. */
const mostLines = 20
const mostText = 2000

/** The code of lines `from` to `to`, both counted from 1. */
export function snippet(text: string, from: number, to: number) {
  const lines = text.split("\n").slice(from - 1, to)
  const kept: string[] = []
  let size = 0
  for (const line of lines) {
    if (kept.length >= mostLines || size + line.length > mostText) break
    kept.push(line)
    size += line.length + 1
  }
  const left = lines.length - kept.length
  if (left > 0) kept.push(`… (${left} more line${left === 1 ? "" : "s"})`)
  return kept.join("\n")
}
/** A comment as the agent reads it: where, what, and the code meant. */
export function remark(
  path: string,
  from: number,
  to: number,
  code: string,
  words: string
) {
  const where = to > from ? `${path}:L${from}-L${to}` : `${path}:L${from}`
  // Longer than any fence in the code itself.
  const longest = Math.max(
    2,
    ...[...code.matchAll(/`+/g)].map(([ticks]) => ticks.length)
  )
  const fence = "`".repeat(longest + 1)
  const language = /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase() ?? ""
  return `${where}: ${words.trim()}\n${fence}${language}\n${code}\n${fence}`
}
