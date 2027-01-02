import type { SearchQuery } from "@codemirror/search"
import type { EditorState } from "@codemirror/state"

export const FIND_MATCH_LIMIT = 1000

export type FindMatch = { from: number; to: number }
export type FindMatches = { matches: Array<FindMatch>; more: boolean }

export const NO_MATCHES: FindMatches = { matches: [], more: false }

export function findMatches(
  state: EditorState,
  query: SearchQuery,
  limit = FIND_MATCH_LIMIT
): FindMatches {
  if (!query.valid) return NO_MATCHES
  const matches: Array<FindMatch> = []
  const cursor = query.getCursor(state)
  for (let step = cursor.next(); !step.done; step = cursor.next()) {
    if (matches.length === limit) return { matches, more: true }
    matches.push({ from: step.value.from, to: step.value.to })
  }
  return { matches, more: false }
}

export function matchFrom({ matches }: FindMatches, position: number) {
  return matches.find(({ from }) => from >= position) ?? matches[0]
}

export function findStatus(
  { matches, more }: FindMatches,
  selection: FindMatch
) {
  if (matches.length === 0) return "No matches"
  const total = `${matches.length.toLocaleString()}${more ? "+" : ""}`
  const index = matches.findIndex(
    ({ from, to }) => from === selection.from && to === selection.to
  )
  if (index >= 0) return `${(index + 1).toLocaleString()} of ${total}`
  return `${total} ${matches.length === 1 ? "match" : "matches"}`
}
