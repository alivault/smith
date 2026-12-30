import { expect, test } from "vite-plus/test"

import { searchGroups, type SearchText } from "./search-rank"

const groups: Array<{ name: string; items: Array<SearchText> }> = [
  {
    name: "App",
    items: [
      { title: "New agent", description: "Start an agent" },
      {
        title: "Open settings",
        description: "Open app settings",
        keywords: ["theme", "display"],
      },
    ],
  },
  {
    name: "Settings",
    items: [
      { title: "Collapsed sidebar", description: "The theme of icons" },
      { title: "Theme", description: "Choose a color palette." },
      { title: "Color theme of code" },
    ],
  },
]

function search(text: string) {
  return searchGroups(
    groups,
    text,
    (group) => group.items,
    (item) => item
  ).flatMap(({ items }) => items.map((item) => item.title))
}

test("the title counts more than the description and the keywords", () => {
  expect(search("theme")).toEqual([
    "Theme",
    "Color theme of code",
    "Collapsed sidebar",
    "Open settings",
  ])
  expect(search("the")[0]).toBe("Theme")
  expect(search("THEME color")[0]).toBe("Color theme of code")
})

test("each word must be there", () => {
  expect(search("theme zebra")).toEqual([])
  expect(search("settings display")).toEqual(["Open settings"])
})

test("without a search, and for equal matches, the order stays", () => {
  expect(search(" ")).toEqual(
    groups.flatMap(({ items }) => items.map((item) => item.title))
  )
  expect(search("agent")).toEqual(["New agent"])
})
