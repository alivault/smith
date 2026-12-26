/** A line of a row's upper or lower half, from one lane to another. */
export type Edge = { from: number; to: number; color: number }
export type GraphRow = {
  lane: number
  color: number
  up: Edge[]
  down: Edge[]
}

/** The lanes that join each commit to its parents, newest commit first. */
export function graph(
  commits: readonly { id: string; parents: readonly string[] }[]
) {
  // What each lane leads to.
  const lanes: ({ id: string; color: number } | undefined)[] = []
  let colors = 0
  let width = 1
  const free = () => {
    const at = lanes.findIndex((lane) => !lane)
    return at < 0 ? lanes.length : at
  }
  const rows = commits.map(({ id, parents }): GraphRow => {
    const known = lanes.findIndex((lane) => lane?.id === id)
    const lane = known < 0 ? free() : known
    const color = lanes[known]?.color ?? colors++
    const up: Edge[] = []
    const down: Edge[] = []
    for (const [i, each] of lanes.entries()) {
      if (!each) continue
      const ends = each.id === id
      up.push({ from: i, to: ends ? lane : i, color: each.color })
      if (ends) lanes[i] = undefined
      else down.push({ from: i, to: i, color: each.color })
    }
    for (const [i, parent] of parents.entries()) {
      let at = lanes.findIndex((each) => each?.id === parent)
      if (at < 0) {
        at = i === 0 ? lane : free()
        lanes[at] = { id: parent, color: i === 0 ? color : colors++ }
      }
      down.push({
        from: lane,
        to: at,
        color: i === 0 ? color : lanes[at]!.color,
      })
    }
    width = Math.max(width, lane + 1, lanes.length)
    while (lanes.length && !lanes.at(-1)) lanes.pop()
    return { lane, color, up, down }
  })
  return { rows, width }
}
