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
