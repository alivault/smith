/**
 * The search of the command palette and the settings. Each word must be in the
 * text of an item. What the user reads counts more than what only the search
 * knows: the title first, then the description, then the keywords.
 */
export type SearchText = {
  title: string
  description?: string
  keywords?: ReadonlyArray<string | undefined>
}

function wordScore(word: string, title: string, { description }: SearchText) {
  if (title.startsWith(word)) return 6
  if (title.includes(` ${word}`)) return 5
  if (title.includes(word)) return 4
  return description?.toLowerCase().includes(word) ? 2 : 1
}

/** 0 when a word is missing; a better match has a higher number. */
export function searchScore(text: SearchText, search: string) {
  const query = search.trim().toLowerCase()
  const words = query.split(/\s+/).filter(Boolean)
  if (words.length === 0) return 1
  const title = text.title.toLowerCase()
  const all = [title, text.description, ...(text.keywords ?? [])]
    .join(" ")
    .toLowerCase()
  if (!words.every((word) => all.includes(word))) return 0
  if (title === query) return 10
  if (title.startsWith(query)) return 9
  const scores = words.map((word) => wordScore(word, title, text))
  return scores.reduce((sum, score) => sum + score, 0) / words.length
}

/**
 * The groups with only the items that match, best first. Equal matches keep
 * their order. Without a search, all stays as it is.
 *
 * Smith does this and not cmdk (`shouldFilter={false}`): cmdk moves the rows
 * in the page and leaves them there when the search is empty again.
 */
export function searchGroups<Group, Item>(
  groups: ReadonlyArray<Group>,
  search: string,
  itemsOf: (group: Group) => ReadonlyArray<Item>,
  textOf: (item: Item, group: Group) => SearchText
): Array<{ group: Group; items: Array<Item> }> {
  if (!search.trim())
    return groups.map((group) => ({ group, items: [...itemsOf(group)] }))
  return groups
    .map((group) => {
      const found = itemsOf(group)
        .map((item) => ({
          item,
          score: searchScore(textOf(item, group), search),
        }))
        .filter(({ score }) => score > 0)
        .sort((left, right) => right.score - left.score)
      return {
        group,
        items: found.map(({ item }) => item),
        best: found[0]?.score ?? 0,
      }
    })
    .filter(({ best }) => best > 0)
    .sort((left, right) => right.best - left.best)
    .map(({ group, items }) => ({ group, items }))
}
