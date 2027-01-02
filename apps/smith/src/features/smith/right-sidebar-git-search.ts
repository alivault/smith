import type { GitCommitSearchMode } from "@/lib/smith/api"

export const GIT_COMMIT_SEARCH_MODES: Array<{
  value: GitCommitSearchMode
  label: string
  suffix: string
}> = [
  { value: "message", label: "Message", suffix: "" },
  { value: "code", label: "Code", suffix: " by code" },
  { value: "author", label: "Author", suffix: " by author" },
  { value: "file", label: "File", suffix: " by file" },
]

export const GIT_COMMIT_SEARCH_MAX_LENGTH = 200
export const GIT_COMMIT_SEARCH_DEBOUNCE_MS = 250

export function isGitCommitSearchMode(
  value: unknown
): value is GitCommitSearchMode {
  return GIT_COMMIT_SEARCH_MODES.some((mode) => mode.value === value)
}

export function gitSearchHighlightRanges(
  text: string,
  query: string
): Array<[number, number]> {
  const needle = query.trim().toLowerCase()
  if (!needle || !text) return []
  const haystack = text.toLowerCase()
  if (haystack.length !== text.length) return []
  const ranges: Array<[number, number]> = []
  let index = haystack.indexOf(needle)
  while (index >= 0) {
    ranges.push([index, index + needle.length])
    index = haystack.indexOf(needle, index + needle.length)
  }
  return ranges
}

export function gitSearchHighlightParts(text: string, query: string) {
  const parts: Array<{ text: string; match: boolean }> = []
  let last = 0
  for (const [start, end] of gitSearchHighlightRanges(text, query)) {
    if (start > last)
      parts.push({ text: text.slice(last, start), match: false })
    parts.push({ text: text.slice(start, end), match: true })
    last = end
  }
  if (last < text.length) parts.push({ text: text.slice(last), match: false })
  return parts
}

const FIELD_SEPARATOR = "\u001f"

export function linearizeGitCommitLines(lines: Array<string>) {
  const fullHashes = lines.map((line) => {
    const tab = line.indexOf("\t")
    return tab < 0 ? "" : (line.slice(tab + 1).split(FIELD_SEPARATOR)[0] ?? "")
  })
  return lines.map((line, index) => {
    const tab = line.indexOf("\t")
    if (tab < 0) return line
    const fields = line.slice(tab + 1).split(FIELD_SEPARATOR)
    if (fields.length < 5) return line
    fields[1] = fullHashes[index + 1] ?? ""
    return `${line.slice(0, tab + 1)}${fields.join(FIELD_SEPARATOR)}`
  })
}
