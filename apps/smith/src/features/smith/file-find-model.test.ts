import { SearchQuery } from "@codemirror/search"
import { EditorState } from "@codemirror/state"
import { describe, expect, test } from "vite-plus/test"

import {
  findMatches,
  findStatus,
  matchFrom,
  NO_MATCHES,
} from "@/features/smith/file-find-model"

const DOC = "one Two\ntwo a.b\ntwo a\\nb"

function search(text: string, limit?: number) {
  const state = EditorState.create({ doc: DOC })
  return findMatches(
    state,
    new SearchQuery({ search: text, literal: true }),
    limit
  )
}

describe("find in a file", () => {
  test("finds all matches, without a difference between capitals and small letters", () => {
    expect(search("two").matches.map(({ from }) => from)).toEqual([4, 8, 16])
  })

  test("takes the text as it is", () => {
    expect(search("a.b").matches).toHaveLength(1)
    expect(search("a\\nb").matches).toHaveLength(1)
  })

  test("an empty text finds nothing", () => {
    expect(search("")).toEqual(NO_MATCHES)
  })

  test("starts at the match after the cursor, and wraps", () => {
    const found = search("two")
    expect(matchFrom(found, 5)?.from).toBe(8)
    expect(matchFrom(found, 20)?.from).toBe(4)
    expect(matchFrom(NO_MATCHES, 0)).toBeUndefined()
  })

  test("tells the place of the match", () => {
    const found = search("two")
    expect(findStatus(found, { from: 8, to: 11 })).toBe("2 of 3")
    expect(findStatus(found, { from: 0, to: 0 })).toBe("3 matches")
    expect(findStatus(search("one"), { from: 5, to: 5 })).toBe("1 match")
    expect(findStatus(NO_MATCHES, { from: 0, to: 0 })).toBe("No matches")
  })

  test("stops at the limit", () => {
    const found = search("two", 2)
    expect(found.matches).toHaveLength(2)
    expect(findStatus(found, { from: 0, to: 0 })).toBe("2+ matches")
  })
})
