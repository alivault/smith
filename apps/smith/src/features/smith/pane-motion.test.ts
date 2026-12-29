import { expect, test } from "vite-plus/test"

import { motionsBetween, type Scene } from "@/features/smith/pane-motion"

const area = { width: 1000, height: 600 }

/** The conversation, and a tool pane of 400 px to the right of it. */
function scene(alone?: string, width = 400): Scene {
  const part = (key: string, x: number, length: number) =>
    [
      key,
      {
        split: { x, y: 0, width: length, height: 600 },
        onScreen: alone ? alone === key : true,
      },
    ] as const
  return {
    area,
    alone,
    parts: new Map([
      part("chat", 0, 1000 - width),
      part("tool", 1000 - width, width),
      part("line", 1000 - width, 0),
    ]),
  }
}
const by = (x: number, width = 0) => ({ x, y: 0, width, height: 0 })

test("a pane that opens comes in at the edge", () => {
  const closed: Scene = {
    area,
    alone: "chat",
    parts: new Map([
      ["chat", { split: { x: 0, y: 0, ...area }, onScreen: true }],
    ]),
  }
  const opens = [
    { key: "chat", type: "move", by: by(0, 400) },
    { key: "tool", type: "move", by: by(400) },
    { key: "line", type: "move", by: by(400) },
  ]
  expect(motionsBetween(closed, scene())).toEqual(opens)
  expect(motionsBetween(scene("chat"), scene())).toEqual(opens)
})

test("the pane beside an expanded pane goes out at its side", () => {
  expect(motionsBetween(scene(), scene("chat"))).toEqual([
    { key: "chat", type: "move", by: by(0, -400) },
    { key: "tool", type: "leave", by: by(400) },
    { key: "line", type: "leave", by: by(400) },
  ])
  expect(motionsBetween(scene(), scene("tool"))).toEqual([
    { key: "chat", type: "leave", by: by(-600) },
    { key: "tool", type: "move", by: by(600, -600) },
    { key: "line", type: "leave", by: by(-600) },
  ])
})

test("a pane that gets wider moves its line and its neighbour", () => {
  expect(motionsBetween(scene(), scene(undefined, 600))).toEqual([
    { key: "chat", type: "move", by: by(0, 200) },
    { key: "tool", type: "move", by: by(200, -200) },
    { key: "line", type: "move", by: by(200) },
  ])
  expect(motionsBetween(scene(), scene())).toEqual([])
})
